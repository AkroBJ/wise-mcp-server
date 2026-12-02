// Port of tests/test_registration.py
import { describe, expect, it } from "vitest";
import { EVERYTHING, makeServer } from "./testing/helpers.js";

const WRITE_TOOLS = new Set([
  "create_invoice_draft",
  "update_invoice_draft",
  "publish_invoice",
  "cancel_invoice",
  "create_webhook_subscription",
  "delete_webhook_subscription",
  "create_recipient",
  "delete_recipient",
  "create_quote",
  "update_quote",
  "validate_transfer_requirements",
  "create_transfer",
  "cancel_transfer",
  "prepare_fund_transfer",
  "execute_fund_transfer",
  "create_batch_group",
  "add_batch_transfer",
  "update_batch_group_status",
  "prepare_fund_batch_group",
  "execute_fund_batch_group",
  "open_balance",
  "close_balance",
  "prepare_balance_conversion",
  "execute_balance_conversion",
  "prepare_balance_move",
  "execute_balance_move",
]);

type ListedTool = { name: string; annotations: Record<string, unknown>; outputSchema: unknown };
const tools = (env: Record<string, string> = {}) =>
  new Map((makeServer(env).server.listTools() as unknown as ListedTool[]).map((t) => [t.name, t]));

describe("registration", () => {
  it("default registers only read tools", () => {
    const s = makeServer();
    const t = new Map((s.server.listTools() as unknown as ListedTool[]).map((x) => [x.name, x]));
    expect(t.size).toBeGreaterThan(0);
    for (const name of t.keys()) expect(WRITE_TOOLS.has(name)).toBe(false);
    for (const x of t.values()) expect(x.annotations["readOnlyHint"]).toBe(true);
    expect(new Set(s.app.skippedTools.keys())).toEqual(WRITE_TOOLS);
  });

  it("everything enabled registers all", () => {
    const t = tools({ WISE_ENABLE: EVERYTHING });
    for (const w of WRITE_TOOLS) expect(t.has(w)).toBe(true);
    expect(t.size).toBe(56);
  });

  for (const [scope, expected] of [
    ["invoices", ["create_invoice_draft", "update_invoice_draft", "publish_invoice", "cancel_invoice"]],
    ["webhooks", ["create_webhook_subscription", "delete_webhook_subscription"]],
    ["recipients", ["create_recipient", "delete_recipient"]],
    ["quotes", ["create_quote", "update_quote"]],
    ["transfers", ["validate_transfer_requirements", "create_transfer", "cancel_transfer"]],
    ["transfer_funding", ["prepare_fund_transfer", "execute_fund_transfer"]],
  ] as const) {
    it(`single scope ${scope}`, () => {
      const t = tools({ WISE_ENABLE: scope });
      expect(new Set([...t.keys()].filter((n) => WRITE_TOOLS.has(n)))).toEqual(new Set(expected));
    });
  }

  it("annotations are consistent", () => {
    for (const [name, tool] of tools({ WISE_ENABLE: EVERYTHING })) {
      const a = tool.annotations;
      expect(a && a["title"], name).toBeTruthy();
      expect(tool.outputSchema, name).toBeTruthy();
      if (/^(list_|get_|prepare_|compare_)/.test(name) || name === "validate_transfer_requirements") {
        expect(a["readOnlyHint"], name).toBe(true);
      } else expect(a["readOnlyHint"], name).toBe(false);
      if (/^(execute_|delete_|close_|cancel_)/.test(name) || name === "publish_invoice") expect(a["destructiveHint"], name).toBe(true);
      if (name.startsWith("create_")) expect(a["destructiveHint"], name).toBe(false);
    }
  });

  it("tool input validation", async () => {
    const s = makeServer();
    expect((await s.call("get_exchange_rate", { source: "eur", target: "USD" })).isError).toBe(true);
    expect((await s.call("list_balances", { profile_id: -1 })).isError).toBe(true);
  });
});
