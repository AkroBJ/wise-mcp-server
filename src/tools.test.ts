// Port of tests/test_tools.py: every tool through the MCP call path against mocked Wise endpoints.
import { describe, expect, it } from "vitest";
import { EVERYTHING, auditLines, makeServer, res, sc, textOf, writesSent } from "./testing/helpers.js";

const READ_CASES: [string, Record<string, unknown>, string, unknown][] = [
  ["list_profiles", {}, "/v2/profiles", [{ id: 1, type: "BUSINESS", businessName: "X" }]],
  ["get_profile", { profile_id: 1 }, "/v2/profiles/1", { id: 1 }],
  ["get_current_user", {}, "/v1/me", { id: 3 }],
  ["list_balances", { profile_id: 1 }, "/v4/profiles/1/balances", [{ id: 2 }]],
  ["get_balance", { profile_id: 1, balance_id: 2 }, "/v4/profiles/1/balances/2", { id: 2 }],
  ["get_total_funds", { profile_id: 1, currency: "USD" }, "/v1/profiles/1/total-funds/USD", { totalWorth: {} }],
  ["get_balance_capacity", { profile_id: 1, currency: "USD" }, "/v1/profiles/1/balance-capacity", { hasLimit: false }],
  ["list_account_details_orders", { profile_id: 1, currency: "EUR" }, "/v3/profiles/1/account-details-orders", []],
  ["list_activities", { profile_id: 1, since: "2026-01-01", size: 5 }, "/v1/profiles/1/activities", { cursor: "c2", activities: [{ id: "a", type: "CARD_PAYMENT" }] }],
  [
    "get_balance_statement",
    { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2026-01-01", interval_end: "2026-01-31" },
    "/v1/profiles/1/balance-statements/2/statement.json",
    { transactions: [] },
  ],
  ["list_transfers", { profile_id: 1, limit: 5 }, "/v1/transfers", [{ id: 7 }]],
  ["get_transfer", { transfer_id: 7 }, "/v1/transfers/7", { id: 7 }],
  ["list_transfer_payments", { transfer_id: 7 }, "/v1/transfers/7/payments", []],
  ["get_delivery_estimate", { transfer_id: 7 }, "/v1/delivery-estimates/7", { estimatedDeliveryDate: "x" }],
  ["list_recipients", { profile_id: 1, currency: "EUR" }, "/v2/accounts", { content: [{ id: 5 }] }],
  ["get_recipient", { recipient_id: 5 }, "/v2/accounts/5", { id: 5 }],
  ["get_account_requirements", { source_currency: "EUR", target_currency: "GBP", source_amount: 10 }, "/v1/account-requirements", [{ type: "sort_code" }]],
  ["get_exchange_rate", { source: "EUR", target: "USD" }, "/v1/rates", [{ rate: 1.1 }]],
  ["get_rate_history", { source: "EUR", target: "USD", start: "2026-01-01", end: "2026-01-05" }, "/v1/rates", [{ rate: 1.1 }]],
  ["list_currencies", {}, "/v1/currencies", [{ code: "EUR" }]],
  ["compare_prices", { source_currency: "EUR", target_currency: "USD", send_amount: 100 }, "/v4/comparisons", { providers: [] }],
  ["get_quote", { profile_id: 1, quote_id: "q-1" }, "/v3/profiles/1/quotes/q-1", { id: "q-1" }],
  ["list_payment_requests", { profile_id: 1 }, "/v2/profiles/1/acquiring/payment-requests", { content: [{ id: "pr" }], nextCursor: null }],
  ["get_payment_request", { profile_id: 1, payment_request_id: "pr-1" }, "/v2/profiles/1/acquiring/payment-requests/pr-1", { id: "pr-1" }],
  ["get_invoice_currency_options", { profile_id: 1 }, "/v1/profiles/1/acquiring/requesting-configuration/currency-options", { balances: [] }],
  ["list_webhook_subscriptions", { profile_id: 1 }, "/v3/profiles/1/subscriptions", []],
  ["get_batch_group", { profile_id: 1, batch_group_id: "bg-1" }, "/v3/profiles/1/batch-groups/bg-1", { id: "bg-1" }],
];

describe("tools", () => {
  for (const [tool, args, path, payload] of READ_CASES) {
    it(`read tool ${tool}`, async () => {
      const s = makeServer();
      const route = s.router.get(path).mock(res(200, payload));
      const r = await s.call(tool, args);
      expect(r.isError, textOf(r)).toBe(false);
      expect(route.called).toBe(true);
      expect(typeof r.structuredContent).toBe("object");
    });
  }

  it("activity and statement params", async () => {
    const s = makeServer();
    const acts = s.router.get("/v1/profiles/1/activities").mock(res(200, { cursor: "next", activities: [] }));
    const stmt = s.router.get("/v1/profiles/1/balance-statements/2/statement.json").mock(res(200, {}));
    const r = await s.call("list_activities", { profile_id: 1, monetary_resource_type: "TRANSFER", until: "2026-02-01", cursor: "abc" });
    expect(sc(r)["next_cursor"]).toBe("next");
    const q = acts.calls[0].url.searchParams;
    expect(q.get("monetaryResourceType")).toBe("TRANSFER");
    expect(q.get("nextCursor")).toBe("abc");
    expect(q.get("until")).toBe("2026-02-01T23:59:59.999Z");
    const tooLong = await s.call("get_balance_statement", {
      profile_id: 1,
      balance_id: 2,
      currency: "EUR",
      interval_start: "2024-01-01",
      interval_end: "2026-01-01",
    });
    expect(tooLong.isError && textOf(tooLong).includes("469")).toBe(true);
    expect(stmt.called).toBe(false);
  });

  it("account details split ACTIVE and AVAILABLE", async () => {
    const s = makeServer();
    s.router.get("/v1/profiles/1/account-details").mock(
      res(200, [
        {
          id: 1,
          currency: { code: "EUR" },
          status: "ACTIVE",
          balanceId: 9,
          title: "EUR",
          receiveOptions: [{ type: "LOCAL", title: "Local", details: [{ title: "IBAN", body: "BE00" }] }],
        },
        { id: 2, currency: { code: "JPY" }, status: "AVAILABLE", title: "JPY", receiveOptions: [{ details: [{ title: "Account", body: "xxxx" }] }] },
      ]),
    );
    const r = sc(await s.call("get_account_details", { profile_id: 1 }));
    expect(r["active_count"]).toBe(1);
    expect((r["active"] as Record<string, unknown>[])[0]["currency"]).toBe("EUR");
    expect(r["not_opened_count"]).toBe(1);
    expect(JSON.stringify(r)).not.toContain("xxxx");
    const r2 = sc(await s.call("get_account_details", { profile_id: 1, include_not_opened: true }));
    expect((r2["not_opened"] as Record<string, unknown>[])[0]["currency"]).toBe("JPY");
  });

  it("profile allowlist filters and blocks", async () => {
    const s = makeServer({ WISE_ALLOWED_PROFILE_IDS: "1" });
    s.router.get("/v2/profiles").mock(res(200, [{ id: 1 }, { id: 2 }]));
    const r = await s.call("list_profiles", {});
    expect((sc(r)["items"] as { id: number }[]).map((p) => p.id)).toEqual([1]);
    const blocked = await s.call("list_balances", { profile_id: 2 });
    expect(blocked.isError && textOf(blocked).includes("WISE_ALLOWED_PROFILE_IDS")).toBe(true);
  });

  it("multi-currency account", async () => {
    const s = makeServer();
    s.router.get("/v4/profiles/1/multi-currency-account").mock(res(200, { id: 1 }));
    const base = "/v2/borderless-accounts-configuration/profiles/1";
    s.router.get(`${base}/available-currencies`).mock(res(200, ["EUR"]));
    s.router.get(`${base}/payin-currencies`).mock(res(200, ["USD"]));
    expect(sc(await s.call("get_multi_currency_account", { profile_id: 1 }))).toEqual({
      account: { id: 1 },
      balance_currencies: ["EUR"],
      payin_currencies: ["USD"],
    });
  });

  it("get_permissions", async () => {
    const s = makeServer({ WISE_ENABLE: "invoices", WISE_DENY: "transfers" });
    const r = sc(await s.call("get_permissions", {}));
    expect(r["registered_tools"]).toHaveProperty("create_invoice_draft");
    expect(r["denied_scopes"]).toContain("transfers");
  });

  // --- invoices --------------------------------------------------------------------------
  it("invoice draft flow and publish confirmation", async () => {
    const s = makeServer({ WISE_ENABLE: "invoices" });
    s.router.get("/v4/profiles/1/balances/9").mock(res(200, { currency: "EUR" }));
    const create = s.router.post("/v2/profiles/1/acquiring/payment-requests").mock(res(200, { id: "pr-1", invoice: { invoiceNumber: "INV-7" } }));
    const fill = s.router.put("/v2/profiles/1/acquiring/payment-requests/pr-1").mock(res(200, { id: "pr-1", status: "DRAFT" }));
    const publish = s.router.put("/v2/profiles/1/acquiring/payment-requests/pr-1/status").mock(res(200, { id: "pr-1", status: "PUBLISHED" }));
    const r = await s.call("create_invoice_draft", {
      profile_id: 1,
      balance_id: 9,
      line_items: [{ name: "Dev", unit_price: 100, quantity: 2, tax: { percentage: 20 } }],
      payer: { name: "ACME", email: "a@b.co", address: { country_iso3_code: "fra" } },
      message: "VAT FR123",
    });
    expect(r.isError, textOf(r)).toBe(false);
    expect(sc(r)["status"]).toBe("DRAFT");
    const body = JSON.parse(fill.calls[0].body);
    expect(body["invoiceNumber"]).toBe("INV-7");
    expect(body["selectedPaymentMethods"]).toEqual(["BANK_TRANSFER"]);
    expect(body["lineItems"][0]["unitPrice"]).toEqual({ value: 100.0, currency: "EUR" });
    expect(fill.calls[0].body).toContain('"unitPrice":{"value":100.0,"currency":"EUR"}');
    expect(body["payer"]["address"]["countryIso3Code"]).toBe("FRA");
    expect(JSON.parse(create.calls[0].body)["lineItems"]).toEqual([]);
    expect(publish.called).toBe(false);

    const refused = await s.call("publish_invoice", { profile_id: 1, payment_request_id: "pr-1" });
    expect(refused.isError && !publish.called).toBe(true);
    const ok = await s.call("publish_invoice", { profile_id: 1, payment_request_id: "pr-1", confirm: true });
    expect(sc(ok)["status"]).toBe("PUBLISHED");
    expect(JSON.parse(publish.calls[0].body)).toEqual({ status: "PUBLISHED" });
    expect((await s.call("cancel_invoice", { profile_id: 1, payment_request_id: "pr-1" })).isError).toBe(true);
    const cancelled = await s.call("cancel_invoice", { profile_id: 1, payment_request_id: "pr-1", confirm: true });
    expect(cancelled.isError).toBe(false);
    expect(JSON.parse(publish.calls[1].body)).toEqual({ status: "INVALIDATED" });
    const upd = await s.call("update_invoice_draft", {
      profile_id: 1,
      payment_request_id: "pr-1",
      balance_id: 9,
      due_date: "2026-12-31",
      line_items: [{ name: "Dev", unit_price: 1 }],
      payer: { name: "ACME" },
    });
    expect(upd.isError).toBe(false);
    const events = auditLines(s.app).map((e) => e["event"]);
    expect(events.filter((e) => e === "write_ok").length).toBe(5);
    expect(events).toContain("write_blocked");
  });

  // --- webhooks / recipients / quotes ------------------------------------------------------
  it("webhooks, recipients, quotes", async () => {
    const s = makeServer({ WISE_ENABLE: "webhooks,recipients,quotes", WISE_ALLOWED_RECIPIENT_IDS: "5" });
    s.router.post("/v3/profiles/1/subscriptions").mock(res(200, { id: "s-1" }));
    s.router.delete("/v3/profiles/1/subscriptions/s-1").mock(res(204));
    s.router.post("/v1/accounts").mock(res(200, { id: 5 }));
    s.router.delete("/v2/accounts/5").mock(res(200, {}));
    const quote = s.router.post("/v3/profiles/1/quotes").mock(res(200, { id: "q" }));
    const patch = s.router.patch("/v3/profiles/1/quotes/q").mock(res(200, { id: "q" }));
    const hook = { profile_id: 1, name: "n", trigger_on: "transfers#state-change" };
    expect((await s.call("create_webhook_subscription", { ...hook, url: "http://x.com/h" })).isError).toBe(true);
    expect((await s.call("create_webhook_subscription", { ...hook, url: "https://x.com/h" })).isError).toBe(false);
    expect((await s.call("delete_webhook_subscription", { profile_id: 1, subscription_id: "s-1" })).isError).toBe(true);
    expect((await s.call("delete_webhook_subscription", { profile_id: 1, subscription_id: "s-1", confirm: true })).isError).toBe(false);
    expect(
      (
        await s.call("create_recipient", {
          profile_id: 1,
          currency: "EUR",
          type: "iban",
          account_holder_name: "Bob B",
          details: { iban: "DE89370400440532013000" },
        })
      ).isError,
    ).toBe(false);
    expect((await s.call("delete_recipient", { recipient_id: 5, confirm: true })).isError).toBe(false);
    expect((await s.call("create_quote", { profile_id: 1, source_currency: "EUR", target_currency: "USD" })).isError).toBe(true);
    const notAllowed = await s.call("create_quote", { profile_id: 1, source_currency: "EUR", target_currency: "USD", source_amount: 5, target_account: 6 });
    expect(notAllowed.isError && textOf(notAllowed).includes("WISE_ALLOWED_RECIPIENT_IDS")).toBe(true);
    expect((await s.call("create_quote", { profile_id: 1, source_currency: "EUR", target_currency: "USD", source_amount: 5 })).isError).toBe(false);
    expect(JSON.parse(quote.calls[0].body)["sourceAmount"]).toBe(5);
    expect(quote.calls[0].body).toContain('"sourceAmount":5.0');
    expect((await s.call("update_quote", { profile_id: 1, quote_id: "q", target_account: 5 })).isError).toBe(false);
    expect(patch.calls[0].headers.get("content-type")).toBe("application/merge-patch+json");
  });

  // --- balance moves -------------------------------------------------------------------------
  it("balance conversion two-step with caps", async () => {
    const s = makeServer({ WISE_ENABLE: "balance_moves", WISE_MAX_AMOUNT_PER_TX: "EUR=100", WISE_MAX_AMOUNT_PER_DAY: "EUR=150" });
    const quote = { id: "q-1", sourceCurrency: "EUR", sourceAmount: 80, targetCurrency: "USD", targetAmount: 90, rate: 1.12 };
    s.router.get("/v3/profiles/1/quotes/q-1").mock(res(200, quote));
    const move = s.router.post("/v2/profiles/1/balance-movements").mock(res(200, { id: 1, state: "COMPLETED" }));
    const noToken = await s.call("execute_balance_conversion", { profile_id: 1, quote_id: "q-1", confirmation_token: "x".repeat(30) });
    expect(noToken.isError && !move.called).toBe(true);
    const prep = await s.call("prepare_balance_conversion", { profile_id: 1, quote_id: "q-1" });
    const token = sc(prep)["confirmation_token"];
    expect((sc(prep)["summary"] as Record<string, unknown>)["sell"]).toBe("80 EUR");
    expect(move.called).toBe(false);
    const done = await s.call("execute_balance_conversion", { profile_id: 1, quote_id: "q-1", confirmation_token: token });
    expect(done.isError, textOf(done)).toBe(false);
    expect(JSON.parse(move.calls[0].body)).toEqual({ quoteId: "q-1" });
    expect(move.calls[0].headers.get("x-idempotence-uuid")).toBeTruthy();
    const replay = await s.call("execute_balance_conversion", { profile_id: 1, quote_id: "q-1", confirmation_token: token });
    expect(replay.isError && move.callCount === 1).toBe(true);
    const over = await s.call("prepare_balance_conversion", { profile_id: 1, quote_id: "q-1" });
    expect(over.isError && textOf(over).includes("PER_DAY")).toBe(true);
    expect(auditLines(s.app).some((e) => e["event"] === "write_blocked")).toBe(true);
  });

  it("balance move parameter binding", async () => {
    const s = makeServer({ WISE_ENABLE: "balance_moves" });
    s.router.get("/v4/profiles/1/balances/2").mock(res(200, { currency: "EUR" }));
    s.router.get("/v4/profiles/1/balances/3").mock(res(200, { currency: "EUR", type: "SAVINGS", name: "Taxes" }));
    const move = s.router.post("/v2/profiles/1/balance-movements").mock(res(200, {}));
    const args = { profile_id: 1, source_balance_id: 2, target_balance_id: 3, amount: 25, currency: "EUR" };
    let token = sc(await s.call("prepare_balance_move", args))["confirmation_token"];
    const tampered = await s.call("execute_balance_move", { ...args, amount: 2500, confirmation_token: token });
    expect(tampered.isError && !move.called).toBe(true);
    token = sc(await s.call("prepare_balance_move", args))["confirmation_token"];
    const ok = await s.call("execute_balance_move", { ...args, confirmation_token: token });
    expect(ok.isError, textOf(ok)).toBe(false);
    expect(JSON.parse(move.calls[0].body)["amount"]).toEqual({ value: 25.0, currency: "EUR" });
    expect(move.calls[0].body).toContain('"amount":{"value":25.0,"currency":"EUR"}');
  });

  it("open and close balance", async () => {
    const s = makeServer({ WISE_ENABLE: "balance_moves" });
    const opened = s.router.post("/v4/profiles/1/balances").mock(res(200, { id: 4 }));
    s.router.delete("/v4/profiles/1/balances/4").mock(res(200, {}));
    expect((await s.call("open_balance", { profile_id: 1, currency: "EUR", type: "SAVINGS" })).isError).toBe(true);
    expect((await s.call("open_balance", { profile_id: 1, currency: "EUR", type: "SAVINGS", name: "Jar" })).isError).toBe(false);
    expect(opened.calls[0].headers.get("x-idempotence-uuid")).toBeTruthy();
    expect((await s.call("close_balance", { profile_id: 1, balance_id: 4 })).isError).toBe(true);
    expect((await s.call("close_balance", { profile_id: 1, balance_id: 4, confirm: true })).isError).toBe(false);
  });

  // --- transfers & batches ---------------------------------------------------------------
  const TRANSFER = {
    id: 7,
    targetAccount: 5,
    sourceCurrency: "EUR",
    sourceValue: 40,
    targetValue: 45,
    targetCurrency: "USD",
    status: "incoming_payment_waiting",
    details: { reference: "r" },
  };

  it("transfer lifecycle when enabled", async () => {
    const s = makeServer({ WISE_ENABLE: EVERYTHING, WISE_ALLOWED_RECIPIENT_IDS: "5", WISE_MAX_AMOUNT_PER_TX: "50" });
    s.router.get("/v1/transfers/7").mock(res(200, TRANSFER));
    s.router.post("/v1/transfer-requirements").mock(res(200, []));
    s.router.get("/v3/profiles/1/quotes/q").mock(res(200, { id: "q", profile: 1, sourceCurrency: "EUR", sourceAmount: 40 }));
    const create = s.router.post("/v1/transfers").mock(res(200, { id: 7 }));
    s.router.put("/v1/transfers/7/cancel").mock(res(200, { id: 7 }));
    const fund = s.router.post("/v3/profiles/1/transfers/7/payments").mock(res(200, { status: "COMPLETED" }));
    expect((await s.call("validate_transfer_requirements", { target_account: 5, quote_uuid: "q" })).isError).toBe(false);
    expect((await s.call("create_transfer", { profile_id: 1, target_account: 6, quote_uuid: "q" })).isError).toBe(true);
    expect((await s.call("create_transfer", { profile_id: 1, target_account: 5, quote_uuid: "q", reference: "inv 1" })).isError).toBe(false);
    expect(JSON.parse(create.calls[0].body)["customerTransactionId"]).toBeTruthy();
    const prep = await s.call("prepare_fund_transfer", { profile_id: 1, transfer_id: 7 });
    const token = sc(prep)["confirmation_token"];
    expect(fund.called).toBe(false);
    const ok = await s.call("execute_fund_transfer", { profile_id: 1, transfer_id: 7, confirmation_token: token });
    expect(ok.isError, textOf(ok)).toBe(false);
    expect(JSON.parse(fund.calls[0].body)).toEqual({ type: "BALANCE" });
    expect((await s.call("cancel_transfer", { transfer_id: 7 })).isError).toBe(true);
    expect((await s.call("cancel_transfer", { transfer_id: 7, confirm: true })).isError).toBe(false);
  });

  it("transfer funding respects per-tx cap", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers,transfer_funding", WISE_MAX_AMOUNT_PER_TX: "EUR=10" });
    s.router.get("/v1/transfers/7").mock(res(200, TRANSFER));
    const r = await s.call("prepare_fund_transfer", { profile_id: 1, transfer_id: 7 });
    expect(r.isError && textOf(r).includes("PER_TX")).toBe(true);
    expect(writesSent(s.router)).toEqual([]);
  });

  it("batch lifecycle when enabled", async () => {
    const s = makeServer({ WISE_ENABLE: "transfers,batch_transfers" });
    const group = { id: "bg-1", name: "Payroll", sourceCurrency: "EUR", transferIds: [7, 8], status: "COMPLETED", version: 2 };
    s.router.get("/v3/profiles/1/batch-groups/bg-1").mock(res(200, group));
    s.router.get("/v1/transfers/7").mock(res(200, TRANSFER));
    s.router.get("/v1/transfers/8").mock(res(200, { ...TRANSFER, id: 8, sourceValue: 2.5 }));
    s.router.post("/v3/profiles/1/batch-groups").mock(res(200, { id: "bg-1" }));
    s.router.post("/v3/profiles/1/batch-groups/bg-1/transfers").mock(res(200, {}));
    s.router.patch("/v3/profiles/1/batch-groups/bg-1").mock(res(200, group));
    const fund = s.router.post("/v3/profiles/1/batch-payments/bg-1/payments").mock(res(200, { status: "COMPLETED" }));
    expect((await s.call("create_batch_group", { profile_id: 1, source_currency: "EUR", name: "Payroll" })).isError).toBe(false);
    expect((await s.call("add_batch_transfer", { profile_id: 1, batch_group_id: "bg-1", target_account: 5, quote_uuid: "q" })).isError).toBe(false);
    expect(
      (await s.call("update_batch_group_status", { profile_id: 1, batch_group_id: "bg-1", status: "COMPLETED", version: 2, confirm: true })).isError,
    ).toBe(false);
    const prep = await s.call("prepare_fund_batch_group", { profile_id: 1, batch_group_id: "bg-1" });
    expect(sc(prep)["amount"]).toBe("42.5");
    const ok = await s.call("execute_fund_batch_group", { profile_id: 1, batch_group_id: "bg-1", confirmation_token: sc(prep)["confirmation_token"] });
    expect(!ok.isError && fund.called).toBe(true);
  });
});
