// Port of tests/test_review_fixes.py (findings S1-S6, D1-D3 of the December 2026 review).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCaps } from "./config.js";
import { Decimal } from "./decimal.js";
import { ConfigError, LimitError, PolicyError } from "./errors.js";
import { SpendLimiter } from "./limits.js";
import { auditLines, makeServer, res, sc, textOf, tmpDir, writesSent } from "./testing/helpers.js";

const QUOTE = { id: "q-1", profile: 1, sourceCurrency: "EUR", sourceAmount: 120.5, targetCurrency: "EUR" };
const TRANSFER = {
  id: 7,
  business: 1,
  user: 3,
  targetAccount: 5,
  sourceCurrency: "EUR",
  sourceValue: 10,
  targetCurrency: "EUR",
  targetValue: 10,
  status: "incoming_payment_waiting",
};
const CREATE = { profile_id: 1, target_account: 5, quote_uuid: "q-1", reference: "INV-42" };
const D = (s: string) => Decimal.parse(s);

describe("review fixes", () => {
  // --- S1 ---------------------------------------------------------------------------------
  it("S1 create_transfer refuses quote of foreign profile", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers", WISE_ALLOWED_PROFILE_IDS: "1" });
    s.router.get("/v3/profiles/2/quotes/q-1").mock(res(200, { ...QUOTE, profile: 2 }));
    s.router.post("/v1/transfers").mock(res(200, { id: 7 }));
    const r = await s.call("create_transfer", { ...CREATE, profile_id: 2 });
    expect(r.isError && textOf(r).includes("WISE_ALLOWED_PROFILE_IDS")).toBe(true);
    expect(writesSent(s.router)).toEqual([]);
  });

  it("S1 create_transfer refuses quote profile mismatch", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers" });
    s.router.get("/v3/profiles/1/quotes/q-1").mock(res(200, { ...QUOTE, profile: 9 }));
    s.router.post("/v1/transfers").mock(res(200, { id: 7 }));
    const r = await s.call("create_transfer", CREATE);
    expect(r.isError && textOf(r).toLowerCase().includes("profile")).toBe(true);
    expect(writesSent(s.router)).toEqual([]);
  });

  it("S1 create_transfer enforces per-tx cap", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers", WISE_MAX_AMOUNT_PER_TX: "EUR=100" });
    s.router.get("/v3/profiles/1/quotes/q-1").mock(res(200, QUOTE));
    s.router.post("/v1/transfers").mock(res(200, { id: 7 }));
    const r = await s.call("create_transfer", CREATE);
    expect(r.isError && textOf(r).includes("WISE_MAX_AMOUNT_PER_TX")).toBe(true);
    expect(writesSent(s.router)).toEqual([]);
    expect(auditLines(s.app).some((e) => e["event"] === "write_blocked")).toBe(true);
  });

  it("S1/D3 create_transfer happy path sends documented fields", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers", WISE_MAX_AMOUNT_PER_TX: "EUR=500" });
    s.router.get("/v3/profiles/1/quotes/q-1").mock(res(200, QUOTE));
    const create = s.router.post("/v1/transfers").mock(res(200, { id: 7, status: "x" }));
    const r = await s.call("create_transfer", {
      ...CREATE,
      transfer_purpose: "verification.transfers.purpose.pay.bills",
      transfer_purpose_sub: "verification.sub.transfers.purpose.pay.interpretation.service",
      invoice_number: "R-2026-118",
    });
    expect(r.isError, textOf(r)).toBe(false);
    const sent = JSON.parse(create.calls[0].body);
    expect(sent["targetAccount"]).toBe(5);
    expect(sent["quoteUuid"]).toBe("q-1");
    expect(sent["details"]).toEqual({
      reference: "INV-42",
      transferPurpose: "verification.transfers.purpose.pay.bills",
      transferPurposeSubTransferPurpose: "verification.sub.transfers.purpose.pay.interpretation.service",
      transferPurposeInvoiceNumber: "R-2026-118",
    });
    expect(sent["customerTransactionId"]).toHaveLength(36);
  });

  // --- S2 ---------------------------------------------------------------------------------
  for (const [tool, args, extraPath] of [
    ["get_transfer", { transfer_id: 7 }, null],
    ["list_transfer_payments", { transfer_id: 7 }, "/v1/transfers/7/payments"],
    ["get_delivery_estimate", { transfer_id: 7 }, "/v1/delivery-estimates/7"],
  ] as const) {
    it(`S2 ${tool} respects the profile allowlist`, async () => {
      const s = makeServer({ WISE_ALLOWED_PROFILE_IDS: "1" });
      s.router.get("/v1/transfers/7").mock(res(200, { ...TRANSFER, business: 2 }));
      const extra = extraPath ? s.router.get(extraPath).mock(res(200, [])) : null;
      const r = await s.call(tool, args);
      expect(r.isError && textOf(r).includes("WISE_ALLOWED_PROFILE_IDS")).toBe(true);
      if (extra) expect(extra.called).toBe(false);
    });
  }

  it("S2 recipient read and delete respect the profile allowlist", async () => {
    const s = makeServer({ WISE_ENABLE: "recipients", WISE_ALLOWED_PROFILE_IDS: "1" });
    s.router.get("/v2/accounts/5").mock(res(200, { id: 5, profileId: 2 }));
    s.router.delete("/v2/accounts/5").mock(res(200, {}));
    expect((await s.call("get_recipient", { recipient_id: 5 })).isError).toBe(true);
    expect((await s.call("delete_recipient", { recipient_id: 5, confirm: true })).isError).toBe(true);
    expect(writesSent(s.router)).toEqual([]);
  });

  it("S2 cancel_transfer respects the profile allowlist", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers", WISE_ALLOWED_PROFILE_IDS: "1" });
    s.router.get("/v1/transfers/7").mock(res(200, { ...TRANSFER, business: 2 }));
    s.router.put("/v1/transfers/7/cancel").mock(res(200, {}));
    expect((await s.call("cancel_transfer", { transfer_id: 7, confirm: true })).isError).toBe(true);
    expect(writesSent(s.router)).toEqual([]);
  });

  it("S2 allowed profile still works", async () => {
    const s = makeServer({ WISE_ALLOWED_PROFILE_IDS: "1" });
    s.router.get("/v1/transfers/7").mock(res(200, TRANSFER));
    s.router.get("/v2/accounts/5").mock(res(200, { id: 5, profileId: 1 }));
    expect((await s.call("get_transfer", { transfer_id: 7 })).isError).toBe(false);
    expect((await s.call("get_recipient", { recipient_id: 5 })).isError).toBe(false);
  });

  it("S2 funding refuses a transfer of another profile", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers,transfer_funding" });
    s.router.get("/v1/transfers/7").mock(res(200, { ...TRANSFER, business: 2 }));
    const r = await s.call("prepare_fund_transfer", { profile_id: 1, transfer_id: 7 });
    expect(r.isError && textOf(r).toLowerCase().includes("profile")).toBe(true);
  });

  it("S2 personal transfer is refused when an allowlist is set", async () => {
    const s = makeServer({ WISE_ALLOWED_PROFILE_IDS: "1" });
    s.router.get("/v1/transfers/7").mock(res(200, { ...TRANSFER, business: null }));
    const r = await s.call("get_transfer", { transfer_id: 7 });
    expect(r.isError && textOf(r).includes("fail closed")).toBe(true);
  });

  it("S2 unexpected transfer payload is refused", async () => {
    const s = makeServer({ WISE_ALLOWED_PROFILE_IDS: "1" });
    s.router.get("/v1/transfers/7").mock(res(200, [1, 2]));
    expect((await s.call("get_transfer", { transfer_id: 7 })).isError).toBe(true);
  });

  // --- S3 ---------------------------------------------------------------------------------
  it("S3 transfers scope alone cannot fund", async () => {
    const s = makeServer({ WISE_ENABLE: "recipients,quotes,transfers" });
    const names = new Set((s.server.listTools() as { name: string }[]).map((t) => t.name));
    for (const n of ["create_transfer", "cancel_transfer", "validate_transfer_requirements"]) expect(names.has(n)).toBe(true);
    expect(names.has("prepare_fund_transfer") || names.has("execute_fund_transfer")).toBe(false);
    s.router.any().mock(res(200, {}));
    await expect(s.app.client.request("POST", "/v3/profiles/1/transfers/7/payments", { json: { type: "BALANCE" } })).rejects.toThrow(
      PolicyError,
    );
    expect(writesSent(s.router)).toEqual([]);
  });

  it("S3 denying transfers also denies funding", () => {
    const s = makeServer({ WISE_ENABLE: "transfer_funding", WISE_DENY: "transfers" });
    expect(s.app.policy.denied.has("transfer_funding" as never)).toBe(true);
  });

  it("S3 Akrodyn configuration registers no money-moving tool", () => {
    const s = makeServer({ WISE_ENABLE: "recipients,quotes,transfers", WISE_DENY: "transfer_funding,batch_transfers,balance_moves" });
    const names = (s.server.listTools() as { name: string }[]).map((t) => t.name);
    expect(names).toContain("create_transfer");
    expect(names.some((n) => n.startsWith("prepare_") || n.startsWith("execute_"))).toBe(false);
  });

  // --- S4 ---------------------------------------------------------------------------------
  it("S4 corrupt spend state fails closed", () => {
    const state = path.join(tmpDir(), "daily-spend.json");
    fs.writeFileSync(state, "{not json");
    expect(() => new SpendLimiter(null, new Map([["EUR", D("100")]]), state).check("EUR", D("1"))).toThrow(/state/);
  });

  it("S4 missing spend state is zero", () => {
    new SpendLimiter(null, new Map([["EUR", D("100")]]), path.join(tmpDir(), "none.json")).check("EUR", D("100"));
  });

  for (const content of ['["not", "a", "dict"]', '{"2026-01-01": "x"}']) {
    it(`S4 unexpected state format fails closed: ${content}`, () => {
      const state = path.join(tmpDir(), "daily-spend.json");
      fs.writeFileSync(state, content);
      expect(() => new SpendLimiter(null, new Map([["EUR", D("100")]]), state).check("EUR", D("1"))).toThrow(/fail closed/);
    });
  }

  for (const value of ["abc", "-5", "Infinity"]) {
    it(`S4 invalid spent value fails closed: ${value}`, () => {
      const lim = new SpendLimiter(null, new Map([["EUR", D("100")]]), path.join(tmpDir(), "daily-spend.json"));
      fs.writeFileSync(lim.statePath, JSON.stringify({ [lim.today()]: { EUR: value } }));
      expect(() => lim.check("EUR", D("1"))).toThrow(/fail closed/);
    });
  }

  it("S4 unreadable state fails closed", () => {
    const state = path.join(tmpDir(), "daily-spend.json");
    fs.mkdirSync(state);
    expect(() => new SpendLimiter(null, new Map([["EUR", D("100")]]), state).check("EUR", D("1"))).toThrow(LimitError);
  });

  // --- S5 ---------------------------------------------------------------------------------
  it("S5 concurrent executes respect the daily cap", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers,transfer_funding", WISE_MAX_AMOUNT_PER_DAY: "EUR=15" });
    s.router.get("/v1/transfers/7").mock(res(200, TRANSFER));
    s.router.get("/v1/transfers/8").mock(res(200, { ...TRANSFER, id: 8 }));
    const slow = async () => {
      await new Promise((r) => setTimeout(r, 50));
      return res(201, { status: "COMPLETED", type: "BALANCE" });
    };
    s.router.post("/v3/profiles/1/transfers/7/payments").mock(slow);
    s.router.post("/v3/profiles/1/transfers/8/payments").mock(slow);
    const t7 = sc(await s.call("prepare_fund_transfer", { profile_id: 1, transfer_id: 7 }));
    const t8 = sc(await s.call("prepare_fund_transfer", { profile_id: 1, transfer_id: 8 }));
    const fn = s.app.toolFunctions.get("execute_fund_transfer")!;
    const results = await Promise.allSettled([
      fn({ profile_id: 1, transfer_id: 7, confirmation_token: t7["confirmation_token"] }),
      fn({ profile_id: 1, transfer_id: 8, confirmation_token: t8["confirmation_token"] }),
    ]);
    expect(results.filter((r) => r.status === "rejected").length).toBe(1);
    expect(writesSent(s.router).length).toBe(1);
  });

  // --- S6 ---------------------------------------------------------------------------------
  for (const raw of ["Infinity", "NaN", "EUR=inf", "EUR=nan", "sNaN"]) {
    it(`S6 non-finite cap is a configuration error: ${raw}`, () => {
      expect(() => parseCaps(raw, "WISE_MAX_AMOUNT_PER_TX")).toThrow(ConfigError);
    });
  }

  // --- D1 ---------------------------------------------------------------------------------
  it("D1 list_recipients uses v2 accounts", async () => {
    const s = makeServer();
    const route = s.router.get("/v2/accounts").mock(res(200, { content: [{ id: 5, profileId: 1 }], seekPositionForNext: 6, size: 1 }));
    const r = await s.call("list_recipients", { profile_id: 1, currency: "EUR", size: 1 });
    expect(r.isError, textOf(r)).toBe(false);
    const q = route.calls[0].url.searchParams;
    expect([q.get("profileId"), q.get("currency"), q.get("size")]).toEqual(["1", "EUR", "1"]);
    expect(sc(r)["items"]).toEqual([{ id: 5, profileId: 1 }]);
    expect(sc(r)["next_seek_position"]).toBe(6);
  });

  it("D1 list_recipients respects the profile allowlist", async () => {
    const s = makeServer({ WISE_ALLOWED_PROFILE_IDS: "1" });
    s.router.get("/v2/accounts").mock(res(200, { content: [] }));
    expect((await s.call("list_recipients", { profile_id: 2 })).isError).toBe(true);
    expect(s.router.calls.length).toBe(0);
  });

  // --- D2 ---------------------------------------------------------------------------------
  it("D2 REJECTED funding is an error and not counted", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers,transfer_funding", WISE_MAX_AMOUNT_PER_DAY: "EUR=100" });
    s.router.get("/v1/transfers/7").mock(res(200, TRANSFER));
    s.router
      .post("/v3/profiles/1/transfers/7/payments")
      .mock(res(201, { status: "REJECTED", errorCode: "balance.payment-option-unavailable", errorMessage: "no funds" }));
    const prep = sc(await s.call("prepare_fund_transfer", { profile_id: 1, transfer_id: 7 }));
    const r = await s.call("execute_fund_transfer", { profile_id: 1, transfer_id: 7, confirmation_token: prep["confirmation_token"] });
    expect(r.isError && textOf(r).includes("REJECTED")).toBe(true);
    expect(s.app.limiter.spentToday("EUR").toString()).toBe("0");
    expect(auditLines(s.app).some((e) => e["event"] === "write_rejected")).toBe(true);
  });

  // --- remaining fail-closed branches -------------------------------------------------------
  it("S1 quote without amount fails closed when a cap is set", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers", WISE_MAX_AMOUNT_PER_TX: "EUR=100" });
    const { sourceAmount: _drop, ...quote } = QUOTE;
    void _drop;
    s.router.get("/v3/profiles/1/quotes/q-1").mock(res(200, quote));
    s.router.post("/v1/transfers").mock(res(200, { id: 7 }));
    const r = await s.call("create_transfer", CREATE);
    expect(r.isError && textOf(r).includes("fail closed")).toBe(true);
    expect(writesSent(s.router)).toEqual([]);
  });

  it("S1 create_transfer refuses a recipient that is not allowlisted", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers", WISE_ALLOWED_RECIPIENT_IDS: "6" });
    s.router.any().mock(res(200, QUOTE));
    const r = await s.call("create_transfer", CREATE);
    expect(r.isError && textOf(r).includes("WISE_ALLOWED_RECIPIENT_IDS")).toBe(true);
    expect(s.router.calls.length).toBe(0);
  });
});
