// Port of tests/test_deny_defense.py: even tools registered by mistake cannot reach denied endpoints.
import { describe, expect, it } from "vitest";
import { PolicyError } from "./errors.js";
import { ROUTES, Scope } from "./policy.js";
import { ALL_BUT_TRANSFERS, EVERYTHING, MockRouter, auditLines, makeServer, res, sc, textOf, writesSent } from "./testing/helpers.js";

const TRANSFER = { id: 77, targetAccount: 5, sourceCurrency: "EUR", sourceValue: 10, status: "x" };
const GROUP = { id: "bg-1", sourceCurrency: "EUR", transferIds: [77], status: "COMPLETED", version: 1 };

const MONEY_CALLS: [string, Record<string, unknown>][] = [
  ["create_transfer", { profile_id: 1, target_account: 5, quote_uuid: "q-1" }],
  ["cancel_transfer", { transfer_id: 77, confirm: true }],
  ["validate_transfer_requirements", { target_account: 5, quote_uuid: "q-1" }],
  ["execute_fund_transfer", { profile_id: 1, transfer_id: 77, confirmation_token: "x".repeat(20) }],
  ["create_batch_group", { profile_id: 1, source_currency: "EUR", name: "b" }],
  ["add_batch_transfer", { profile_id: 1, batch_group_id: "bg-1", target_account: 5, quote_uuid: "q" }],
  ["update_batch_group_status", { profile_id: 1, batch_group_id: "bg-1", status: "COMPLETED", version: 1, confirm: true }],
  ["execute_fund_batch_group", { profile_id: 1, batch_group_id: "bg-1", confirmation_token: "x".repeat(20) }],
];

function mockEverything(router: MockRouter): void {
  router.get("/v1/transfers/77").mock(res(200, TRANSFER));
  router.get("/v3/profiles/1/batch-groups/bg-1").mock(res(200, GROUP));
  router.get("/v3/profiles/1/quotes/q-1").mock(res(200, { id: "q-1", profile: 1, sourceCurrency: "EUR", sourceAmount: 5 }));
  router.any().mock(res(200, { id: 1 }));
}

describe("defense in depth", () => {
  for (const [tool, args] of MONEY_CALLS) {
    it(`deny transfers blocks ${tool} even if registered by mistake`, async () => {
      const s = makeServer({ WISE_ENABLE: EVERYTHING, WISE_DENY: "transfers" }, { enforceScopes: false });
      mockEverything(s.router);
      const r = await s.call(tool, args);
      expect(r.isError).toBe(true);
      const t = textOf(r);
      expect(t.includes("hard-denied") || t.includes("onfirmation token"), t).toBe(true);
      expect(writesSent(s.router)).toEqual([]);
    });
  }

  it("prepare tools cannot issue usable tokens when denied", async () => {
    const s = makeServer({ WISE_ENABLE: EVERYTHING, WISE_DENY: "transfers" }, { enforceScopes: false });
    mockEverything(s.router);
    const prep = await s.call("prepare_fund_transfer", { profile_id: 1, transfer_id: 77 });
    const token = sc(prep)["confirmation_token"];
    const r = await s.call("execute_fund_transfer", { profile_id: 1, transfer_id: 77, confirmation_token: token });
    expect(r.isError && textOf(r).includes("hard-denied")).toBe(true);
    expect(writesSent(s.router)).toEqual([]);
    expect(auditLines(s.app).some((e) => e["event"] === "write_blocked")).toBe(true);
  });

  for (const route of ROUTES.filter((r) => [Scope.TRANSFERS, Scope.TRANSFER_FUNDING, Scope.BATCH_TRANSFERS].includes(r.scope))) {
    it(`client refuses ${route.method} ${route.template} when transfers are denied`, async () => {
      const s = makeServer({ WISE_ENABLE: EVERYTHING, WISE_DENY: "transfers" });
      s.router.any().mock(res(200, {}));
      const p = route.template.replace("{p}", "1").replace("{id}", "2").replace("{uuid}", "u-1");
      await expect(s.app.client.request(route.method, p, { json: {} })).rejects.toThrow(PolicyError);
      expect(s.router.calls.length).toBe(0);
    });
  }

  it("read-only mode blocks all writes even if registered", async () => {
    const s = makeServer({ WISE_ENABLE: EVERYTHING, WISE_READ_ONLY: "true" }, { enforceScopes: false });
    mockEverything(s.router);
    const calls: [string, Record<string, unknown>][] = [
      ["create_recipient", { profile_id: 1, currency: "EUR", type: "iban", account_holder_name: "Ab", details: {} }],
      ["create_webhook_subscription", { profile_id: 1, name: "n", trigger_on: "transfers#state-change", url: "https://example.com/h" }],
      ["open_balance", { profile_id: 1, currency: "EUR" }],
      ["publish_invoice", { profile_id: 1, payment_request_id: "pr-1", confirm: true }],
      ["create_quote", { profile_id: 1, source_currency: "EUR", target_currency: "USD", source_amount: 5 }],
      ...MONEY_CALLS,
    ];
    for (const [tool, args] of calls) expect((await s.call(tool, args)).isError, tool).toBe(true);
    expect(writesSent(s.router)).toEqual([]);
  });

  it("safe default config allows balance moves but never transfers", () => {
    const s = makeServer({ WISE_ENABLE: ALL_BUT_TRANSFERS, WISE_DENY: "transfers,batch_transfers" });
    const names = new Set((s.server.listTools() as { name: string }[]).map((t) => t.name));
    expect(names.has("prepare_balance_move") && names.has("create_invoice_draft")).toBe(true);
    expect([...names].some((n) => n.includes("transfer") && !n.startsWith("list_") && !n.startsWith("get_"))).toBe(false);
    expect(names.has("create_batch_group")).toBe(false);
  });
});
