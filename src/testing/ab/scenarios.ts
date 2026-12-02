/**
 * A/B scenarios: each one runs against the Python reference server and the TypeScript server
 * with the same environment and the same scripted Wise responses. Everything observable is
 * compared: tool results, HTTP requests sent to Wise, audit log, spend state, retry delays.
 */

import type { MockResponse, MockRoute } from "./mockwise.js";

export interface Step {
  tool: string;
  /** arguments as a JS object (serialised with JSON.stringify) */
  args?: Record<string, unknown>;
  /** arguments as raw JSON text (to send 10.0 as a float, etc.) */
  argsRaw?: string;
  /** inject `confirmation_token` from the structured result of an earlier step */
  tokenFrom?: number;
  /** mutate the token taken from tokenFrom (tampering tests) */
  tamper?: "flip-mac" | "garbage";
}

export interface Scenario {
  name: string;
  env?: Record<string, string>;
  routes?: MockRoute[];
  steps: Step[];
  /** files to create before starting each server; paths may use {DATA} and {SHARED} */
  files?: Record<string, string>;
  /** directories to create (e.g. to make a path unwritable) */
  dirs?: string[];
}

const J = (json: unknown, status = 200, headers?: Record<string, string>): MockResponse => ({ json, status, headers });
const T = (body: string, status = 200, headers?: Record<string, string>): MockResponse => ({ body, status, headers });
const route = (method: string, path: string, ...responses: MockResponse[]): MockRoute => ({ method, path, responses });
const get = (path: string, ...r: MockResponse[]) => route("GET", path, ...r);
const post = (path: string, ...r: MockResponse[]) => route("POST", path, ...r);

const EVERYTHING = "invoices,webhooks,recipients,quotes,transfers,transfer_funding,batch_transfers,balance_moves";
const AKRODYN = {
  WISE_ENABLE: "recipients,quotes,transfers",
  WISE_DENY: "transfer_funding,batch_transfers,balance_moves,invoices,webhooks",
  WISE_MAX_AMOUNT_PER_TX: "CHF=5000,EUR=5000",
};

const PROFILES = [
  { id: 1, type: "BUSINESS", businessName: "Akrodyn GmbH", currentState: "VISIBLE" },
  { id: 2, type: "PERSONAL", fullName: "Björn Joos", currentState: "VISIBLE" },
  { id: 3, type: "BUSINESS", fullName: "", businessName: "Other AG" },
];
const TRANSFER = {
  id: 7,
  business: 1,
  user: 3,
  targetAccount: 5,
  sourceCurrency: "EUR",
  sourceValue: 40.0,
  targetCurrency: "CHF",
  targetValue: 37.5,
  rate: 0.9375,
  status: "incoming_payment_waiting",
  details: { reference: "INV-42" },
};
const transferBody = (o: Record<string, unknown> = {}) => JSON.stringify({ ...TRANSFER, ...o }).replace('"sourceValue":40', '"sourceValue":40.0');
const QUOTE = '{"id":"q-1","profile":1,"sourceCurrency":"EUR","sourceAmount":120.50,"targetCurrency":"CHF","targetAmount":112.0,"rate":0.93,"expirationTime":"2026-12-02T15:00:00Z"}';
const ACCOUNT_DETAILS = [
  {
    id: 11,
    currency: { code: "EUR", name: "Euro" },
    balanceId: 100,
    title: "EUR details",
    status: "ACTIVE",
    deprecated: false,
    receiveOptions: [
      {
        type: "LOCAL",
        title: "Local",
        details: [
          { title: "IBAN", body: "BE12 3456 7890 1234" },
          "junk",
          { title: "BIC", body: "TRWIBEB1XXX", hidden: true },
        ],
      },
      "not-a-dict",
    ],
  },
  { currency: { code: "USD" }, status: "AVAILABLE", title: "USD" },
  { currency: null, status: "AVAILABLE", title: "None" },
];

const LINE = { name: "Engineering", unit_price: 1500, quantity: 2, tax: { percentage: 8.1 } };
const PAYER = { name: "ACME AG", email: "ap@acme.ch", address: { country_iso3_code: "che", first_line: "Bahnhofstr. 1" } };

export const RSA_KEY_PEM = "{SHARED}/sca.pem";

export const SCENARIOS: Scenario[] = [
  // ======================================================================== read: profiles
  {
    name: "read/profiles and user",
    routes: [get("/v2/profiles", J(PROFILES)), get("/v2/profiles/1", J(PROFILES[0])), get("/v1/me", J({ id: 3, email: "x@y.ch" }))],
    steps: [{ tool: "list_profiles" }, { tool: "get_profile", args: { profile_id: 1 } }, { tool: "get_current_user" }],
  },
  {
    name: "read/profiles filtered by allowlist",
    env: { WISE_ALLOWED_PROFILE_IDS: "1,3" },
    routes: [get("/v2/profiles", J(PROFILES))],
    steps: [{ tool: "list_profiles" }, { tool: "get_profile", args: { profile_id: 2 } }, { tool: "get_permissions" }],
  },
  {
    name: "read/profiles non-list and non-dict payloads",
    routes: [get("/v2/profiles", J({ unexpected: true })), get("/v1/me", J([1, 2])), get("/v2/profiles/1", T("null"))],
    steps: [{ tool: "list_profiles" }, { tool: "get_current_user" }, { tool: "get_profile", args: { profile_id: 1 } }],
  },
  {
    name: "read/profiles list with a non-dict entry crashes like Python",
    routes: [get("/v2/profiles", J([PROFILES[0], "oops"]))],
    steps: [{ tool: "list_profiles" }],
  },
  // ======================================================================== read: balances
  {
    name: "read/balances",
    routes: [
      get("/v4/profiles/1/balances", T('[{"id":2,"currency":"EUR","amount":{"value":10.0,"currency":"EUR"}}]')),
      get("/v4/profiles/1/balances/2", T('{"id":2,"currency":"EUR","amount":{"value":1234.5,"currency":"EUR"}}')),
      get("/v1/profiles/1/total-funds/CHF", J({ totalWorth: { value: 1, currency: "CHF" } })),
      get("/v1/profiles/1/balance-capacity", J({ hasLimit: false })),
    ],
    steps: [
      { tool: "list_balances", args: { profile_id: 1 } },
      { tool: "list_balances", args: { profile_id: 1, types: ["SAVINGS"] } },
      { tool: "list_balances", args: { profile_id: 1, types: '["STANDARD"]' } },
      { tool: "get_balance", args: { profile_id: 1, balance_id: 2 } },
      { tool: "get_total_funds", args: { profile_id: 1, currency: "CHF" } },
      { tool: "get_balance_capacity", args: { profile_id: 1, currency: "EUR" } },
    ],
  },
  {
    name: "read/account details, orders, multi-currency account",
    routes: [
      get("/v1/profiles/1/account-details", J(ACCOUNT_DETAILS)),
      get("/v3/profiles/1/account-details-orders", J([{ status: "DONE", currency: "EUR" }])),
      get("/v4/profiles/1/multi-currency-account", J({ id: 9 })),
      get("/v2/borderless-accounts-configuration/profiles/1/available-currencies", J(["EUR", "CHF"])),
      get("/v2/borderless-accounts-configuration/profiles/1/payin-currencies", J(["EUR"])),
    ],
    steps: [
      { tool: "get_account_details", args: { profile_id: 1 } },
      { tool: "get_account_details", args: { profile_id: 1, include_not_opened: true } },
      { tool: "get_account_details", args: { profile_id: 1, include_not_opened: "yes" } },
      { tool: "list_account_details_orders", args: { profile_id: 1, currency: "EUR" } },
      { tool: "get_multi_currency_account", args: { profile_id: 1 } },
    ],
  },
  {
    name: "read/account details odd payloads",
    routes: [get("/v1/profiles/1/account-details", J({ not: "a list" }), J([{ currency: "EUR", status: "ACTIVE" }]))],
    steps: [{ tool: "get_account_details", args: { profile_id: 1 } }, { tool: "get_account_details", args: { profile_id: 1 } }],
  },
  // ======================================================================== read: activities & statements
  {
    name: "read/activities with all filters",
    routes: [get("/v1/profiles/1/activities", J({ cursor: "c2", activities: [{ id: "a", type: "CARD_PAYMENT" }] }), J({ cursor: null, activities: null }), J([1]))],
    steps: [
      {
        tool: "list_activities",
        args: {
          profile_id: 1,
          monetary_resource_type: "TRANSFER",
          status: "COMPLETED",
          since: "2026-01-01",
          until: "2026-01-31",
          cursor: "c1",
          size: 5,
        },
      },
      { tool: "list_activities", args: { profile_id: 1, since: "2026-03-29T01:30:00+02:00", until: "2026-03-29T03:30:00.123456-0130" } },
      { tool: "list_activities", args: { profile_id: 1 } },
    ],
  },
  {
    name: "read/activities invalid calendar date crashes like Python",
    routes: [get("/v1/profiles/1/activities", J({ activities: [] }))],
    steps: [
      { tool: "list_activities", args: { profile_id: 1, since: "2026-02-30" } },
      { tool: "list_activities", args: { profile_id: 1, until: "2024-02-29" } },
      { tool: "list_activities", args: { profile_id: 1, since: "2026-01-01T24:00" } },
    ],
  },
  {
    name: "read/balance statement validation and request",
    routes: [get("/v1/profiles/1/balance-statements/2/statement.json", J({ transactions: [] }))],
    steps: [
      { tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2026-01-01", interval_end: "2026-01-31" } },
      {
        tool: "get_balance_statement",
        args: {
          profile_id: 1,
          balance_id: 2,
          currency: "EUR",
          interval_start: "2026-01-01T10:00:00Z",
          interval_end: "2026-02-01T09:59:59.9999Z",
          statement_type: "FLAT",
          locale: "de",
        },
      },
      { tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2025-01-01", interval_end: "2026-04-15" } },
      { tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2025-01-01", interval_end: "2026-04-14" } },
      { tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2026-02-01", interval_end: "2026-01-01" } },
      { tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2026-01-01T12:00", interval_end: "2026-01-01T11:00" } },
    ],
  },
  // ======================================================================== read: transfers
  {
    name: "read/transfers",
    routes: [
      get("/v1/transfers", J([{ id: 7 }])),
      get("/v1/transfers/7", T(transferBody())),
      get("/v1/transfers/7/payments", J([{ id: 1, amount: 40 }])),
      get("/v1/delivery-estimates/7", J({ estimatedDeliveryDate: "2026-12-03T12:00:00Z" })),
    ],
    steps: [
      {
        tool: "list_transfers",
        args: { profile_id: 1, status: "outgoing_payment_sent,funds_refunded", created_date_start: "2026-11-01", created_date_end: "2026-11-30", limit: 5, offset: 10 },
      },
      { tool: "list_transfers", args: { profile_id: 1 } },
      { tool: "get_transfer", args: { transfer_id: 7 } },
      { tool: "list_transfer_payments", args: { transfer_id: 7 } },
      { tool: "get_delivery_estimate", args: { transfer_id: 7 } },
    ],
  },
  {
    name: "read/transfers with profile allowlist (allowed, foreign, personal, junk)",
    env: { WISE_ALLOWED_PROFILE_IDS: "1" },
    routes: [
      get("/v1/transfers/7", T(transferBody())),
      get("/v1/transfers/8", T(transferBody({ id: 8, business: 2 }))),
      get("/v1/transfers/9", T(transferBody({ id: 9, business: null }))),
      get("/v1/transfers/10", J([1, 2])),
      get("/v1/transfers/8/payments", J([])),
      get("/v1/delivery-estimates/8", J({})),
      get("/v1/transfers/7/payments", J([])),
      get("/v1/transfers", J([])),
    ],
    steps: [
      { tool: "get_transfer", args: { transfer_id: 7 } },
      { tool: "get_transfer", args: { transfer_id: 8 } },
      { tool: "get_transfer", args: { transfer_id: 9 } },
      { tool: "get_transfer", args: { transfer_id: 10 } },
      { tool: "list_transfer_payments", args: { transfer_id: 8 } },
      { tool: "get_delivery_estimate", args: { transfer_id: 8 } },
      { tool: "list_transfer_payments", args: { transfer_id: 7 } },
      { tool: "list_transfers", args: { profile_id: 2 } },
      { tool: "list_balances", args: { profile_id: 2 } },
    ],
  },
  // ======================================================================== read: recipients
  {
    name: "read/recipients v2 list, get, requirements",
    routes: [
      get("/v2/accounts", J({ content: [{ id: 5, profileId: 1, name: { fullName: "Mouser" } }], seekPositionForNext: 6, size: 1 }), J([{ id: 1 }]), J({ size: 0 })),
      get("/v2/accounts/5", J({ id: 5, profileId: 1, details: { iban: "DE89370400440532013000" } })),
      get("/v1/account-requirements", J([{ type: "iban", fields: [] }])),
    ],
    steps: [
      { tool: "list_recipients", args: { profile_id: 1, currency: "EUR", size: 1, seek_position: 3 } },
      { tool: "list_recipients", args: { profile_id: 1 } },
      { tool: "list_recipients", args: { profile_id: 1 } },
      { tool: "get_recipient", args: { recipient_id: 5 } },
      { tool: "get_account_requirements", argsRaw: '{"source_currency":"CHF","target_currency":"EUR","source_amount":1000}' },
      { tool: "get_account_requirements", argsRaw: '{"source_currency":"CHF","target_currency":"EUR","source_amount":1000.0}' },
      { tool: "get_account_requirements", argsRaw: '{"source_currency":"CHF","target_currency":"EUR","source_amount":"12.5"}' },
    ],
  },
  {
    name: "read/recipients with profile allowlist",
    env: { WISE_ALLOWED_PROFILE_IDS: "1" },
    routes: [
      get("/v2/accounts/5", J({ id: 5, profileId: 1 })),
      get("/v2/accounts/6", J({ id: 6, profileId: 2 })),
      get("/v2/accounts/7", J({ id: 7, profile: 1 })),
      get("/v2/accounts/8", J({ id: 8 })),
      get("/v2/accounts", J({ content: [] })),
    ],
    steps: [
      { tool: "get_recipient", args: { recipient_id: 5 } },
      { tool: "get_recipient", args: { recipient_id: 6 } },
      { tool: "get_recipient", args: { recipient_id: 7 } },
      { tool: "get_recipient", args: { recipient_id: 8 } },
      { tool: "list_recipients", args: { profile_id: 2 } },
      { tool: "list_recipients", args: { profile_id: 1 } },
    ],
  },
  // ======================================================================== read: rates & pricing & misc
  {
    name: "read/rates, currencies, comparisons, quotes",
    routes: [
      get("/v1/rates", T('[{"rate":0.93,"source":"EUR","target":"CHF","time":"2026-12-02T10:00:00+0000"}]')),
      get("/v1/currencies", J([{ code: "EUR" }])),
      get("/v4/comparisons", J({ providers: [] })),
      get("/v3/profiles/1/quotes/q-1", T(QUOTE)),
    ],
    steps: [
      { tool: "get_exchange_rate", args: { source: "EUR", target: "CHF" } },
      { tool: "get_exchange_rate", args: { source: "EUR", target: "CHF", time: "2026-06-01T08:15:00+02:00" } },
      { tool: "get_rate_history", args: { source: "EUR", target: "CHF", start: "2026-01-01", end: "2026-01-31", group: "hour" } },
      { tool: "list_currencies" },
      { tool: "compare_prices", argsRaw: '{"source_currency":"EUR","target_currency":"CHF","send_amount":1000}' },
      { tool: "compare_prices", argsRaw: '{"source_currency":"EUR","target_currency":"CHF","send_amount":99.99}' },
      { tool: "get_quote", args: { profile_id: 1, quote_id: "q-1" } },
    ],
  },
  {
    name: "read/payment requests, webhooks, batch group",
    routes: [
      get("/v2/profiles/1/acquiring/payment-requests", J({ content: [{ id: "pr-1" }], nextCursor: "n2" }), J([{ id: "x" }])),
      get("/v2/profiles/1/acquiring/payment-requests/pr-1", J({ id: "pr-1", status: "DRAFT" })),
      get("/v1/profiles/1/acquiring/requesting-configuration/currency-options", J({ options: [] })),
      get("/v3/profiles/1/subscriptions", J([{ id: "s-1" }])),
      get("/v3/profiles/1/batch-groups/bg-1", J({ id: "bg-1", transferIds: [7] })),
    ],
    steps: [
      { tool: "list_payment_requests", args: { profile_id: 1, status: "DRAFT", cursor: "n1" } },
      { tool: "list_payment_requests", args: { profile_id: 1 } },
      { tool: "get_payment_request", args: { profile_id: 1, payment_request_id: "pr-1" } },
      { tool: "get_invoice_currency_options", args: { profile_id: 1 } },
      { tool: "list_webhook_subscriptions", args: { profile_id: 1 } },
      { tool: "get_batch_group", args: { profile_id: 1, batch_group_id: "bg-1" } },
    ],
  },
  // ======================================================================== permissions / registration
  { name: "policy/default read-only tools", steps: [{ tool: "get_permissions" }, { tool: "create_transfer", args: { profile_id: 1 } }] },
  { name: "policy/everything", env: { WISE_ENABLE: EVERYTHING }, steps: [{ tool: "get_permissions" }] },
  { name: "policy/akrodyn drafts only", env: AKRODYN, steps: [{ tool: "get_permissions" }, { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } }] },
  {
    name: "policy/read-only mode with caps and allowlists",
    env: {
      WISE_ENABLE: EVERYTHING,
      WISE_READ_ONLY: "yes",
      WISE_ALLOWED_PROFILE_IDS: "3, 1",
      WISE_ALLOWED_RECIPIENT_IDS: "9,5",
      WISE_MAX_AMOUNT_PER_TX: "500",
      WISE_MAX_AMOUNT_PER_DAY: "eur:1e3, usd=2_000.50",
      WISE_SANDBOX: "on",
    },
    steps: [{ tool: "get_permissions" }],
  },
  { name: "policy/deny wildcard", env: { WISE_ENABLE: "invoices,quotes", WISE_DENY: "writes" }, steps: [{ tool: "get_permissions" }] },
  { name: "policy/deny transfers implies funding and batches", env: { WISE_ENABLE: EVERYTHING, WISE_DENY: "transfers" }, steps: [{ tool: "get_permissions" }] },
  // ======================================================================== HTTP error handling
  {
    name: "http/error bodies and status codes",
    routes: [
      get("/v1/me", J({ errors: [{ code: "invalid", message: "Bad thing" }] }, 400), J({ message: "nope", code: 42 }, 422), J({ error: "invalid_token", error_description: "expired tok-SECRET-123" }, 401), T("<html>not found</html>", 404), T("", 418), J({ message: "", error: "x" }, 409), J({ errors: [] , message: "m"}, 400, { "x-trace-id": "trace-1" }), J([1, 2], 400)),
    ],
    steps: Array.from({ length: 8 }, () => ({ tool: "get_current_user" })),
  },
  {
    name: "http/GET retries on 5xx and 429 (delays recorded)",
    routes: [get("/v1/me", T("", 503), J({}, 429, { "retry-after": "2" }), J({ id: 1 })), get("/v2/profiles", T("", 500), T("", 502), T("", 504))],
    steps: [{ tool: "get_current_user" }, { tool: "list_profiles" }],
  },
  {
    name: "http/retry-after variants",
    routes: [get("/v1/me", J({}, 429, { "retry-after": "60" }), J({}, 429, { "retry-after": "abc" }), J({ ok: 1 })), get("/v2/profiles", J({}, 429, { "retry-after": " 0.25 " }), J({}, 503, { "retry-after": "inf" }), J([]))],
    steps: [{ tool: "get_current_user" }, { tool: "list_profiles" }],
  },
  {
    name: "http/writes are never retried",
    env: { WISE_ENABLE: "quotes" },
    routes: [post("/v3/profiles/1/quotes", T("", 503))],
    steps: [{ tool: "create_quote", args: { profile_id: 1, source_currency: "EUR", target_currency: "CHF", source_amount: 5 } }],
  },
  {
    name: "http/non-JSON, empty and null success bodies",
    routes: [get("/v1/me", T("hello tok-SECRET-123 DE89370400440532013000"), T(""), T("null"), T('"just a string"'), T("[]"))],
    steps: Array.from({ length: 5 }, () => ({ tool: "get_current_user" })),
  },
  {
    name: "http/redirects are not followed",
    routes: [get("/v1/me", T('{"moved":true}', 302, { location: "https://evil.example/" })), get("/v2/profiles", T("", 301, { location: "/v2/other" }))],
    steps: [{ tool: "get_current_user" }, { tool: "list_profiles" }],
  },
  {
    name: "http/unmocked endpoint reason phrase fallback",
    routes: [get("/v1/me", T("{}", 599))],
    steps: [{ tool: "get_current_user" }],
  },
  // ======================================================================== SCA
  {
    name: "sca/challenge without key",
    routes: [get("/v1/profiles/1/balance-statements/2/statement.json", T("", 403, { "x-2fa-approval-result": "REJECTED", "x-2fa-approval": "ott-1" }))],
    steps: [{ tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2026-01-01", interval_end: "2026-01-31" } }],
  },
  {
    name: "sca/challenge signed and retried",
    env: { WISE_SCA_PRIVATE_KEY_PATH: RSA_KEY_PEM },
    routes: [
      get(
        "/v1/profiles/1/balance-statements/2/statement.json",
        T("", 403, { "x-2fa-approval-result": "REJECTED", "x-2fa-approval": "ott-xyz" }),
        J({ transactions: [{ amount: 1 }] }),
      ),
    ],
    steps: [{ tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2026-01-01", interval_end: "2026-01-31" } }],
  },
  {
    name: "sca/signature rejected",
    env: { WISE_SCA_PRIVATE_KEY_PATH: RSA_KEY_PEM },
    routes: [
      get(
        "/v1/profiles/1/balance-statements/2/statement.json",
        T("", 403, { "x-2fa-approval-result": "REJECTED", "x-2fa-approval": "ott-1" }),
        J({ message: "signature invalid" }, 403, { "x-2fa-approval-result": "REJECTED", "x-2fa-approval": "ott-2" }),
      ),
    ],
    steps: [{ tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2026-01-01", interval_end: "2026-01-31" } }],
  },
  {
    name: "sca/missing key file",
    env: { WISE_SCA_PRIVATE_KEY_PATH: "{DATA}/does-not-exist.pem" },
    routes: [get("/v1/profiles/1/balance-statements/2/statement.json", T("", 403, { "x-2fa-approval-result": "REJECTED", "x-2fa-approval": "ott-1" }))],
    steps: [{ tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2026-01-01", interval_end: "2026-01-31" } }],
  },
  {
    name: "sca/key file is not a key",
    env: { WISE_SCA_PRIVATE_KEY_PATH: "{SHARED}/not-a-key.pem" },
    routes: [get("/v1/profiles/1/balance-statements/2/statement.json", T("", 403, { "x-2fa-approval-result": "REJECTED", "x-2fa-approval": "ott-1" }))],
    steps: [{ tool: "get_balance_statement", args: { profile_id: 1, balance_id: 2, currency: "EUR", interval_start: "2026-01-01", interval_end: "2026-01-31" } }],
  },
  // ======================================================================== invoices
  {
    name: "invoices/create draft (number from Wise), update, publish, cancel",
    env: { WISE_ENABLE: "invoices" },
    routes: [
      get("/v4/profiles/1/balances/2", J({ id: 2, currency: "CHF" })),
      post("/v2/profiles/1/acquiring/payment-requests", J({ id: "pr-9", invoice: { invoiceNumber: "INV-0007" } })),
      route("PUT", "/v2/profiles/1/acquiring/payment-requests/pr-9", J({ id: "pr-9", status: "DRAFT" })),
      route("PUT", "/v2/profiles/1/acquiring/payment-requests/pr-9/status", J({ id: "pr-9", status: "PUBLISHED" })),
    ],
    steps: [
      { tool: "create_invoice_draft", args: { profile_id: 1, balance_id: 2, line_items: [LINE, { name: "Travel", unit_price: 99.95 }], payer: PAYER, issue_date: "2026-11-30", message: "UID CHE-123" } },
      {
        tool: "update_invoice_draft",
        args: {
          profile_id: 1,
          payment_request_id: "pr-9",
          balance_id: 2,
          line_items: [{ name: "Fix", unit_price: 0, tax: { name: "MWST", percentage: 8.1, behaviour: "INCLUDED" } }],
          payer: { name: "Solo" },
          due_date: "2026-12-31",
          issue_date: "2026-12-01T09:30:00+01:00",
          invoice_number: "R-2026/118",
          payment_methods: ["PAY_WITH_WISE", "BANK_TRANSFER"],
        },
      },
      { tool: "publish_invoice", args: { profile_id: 1, payment_request_id: "pr-9" } },
      { tool: "publish_invoice", args: { profile_id: 1, payment_request_id: "pr-9", confirm: true } },
      { tool: "cancel_invoice", args: { profile_id: 1, payment_request_id: "pr-9", confirm: "true" } },
    ],
  },
  {
    name: "invoices/draft with given number, due days and JSON-string payer",
    env: { WISE_ENABLE: "invoices" },
    routes: [
      get("/v4/profiles/1/balances/2", J({ id: 2, currency: "EUR" })),
      post("/v2/profiles/1/acquiring/payment-requests", J({ id: 77 })),
      route("PUT", "/v2/profiles/1/acquiring/payment-requests/77", J({ status: "DRAFT" })),
    ],
    steps: [
      {
        tool: "create_invoice_draft",
        args: { profile_id: 1, balance_id: 2, line_items: '[{"name":"A","unit_price":1}]', payer: '{"name":"JSON Payer"}', due_days: 10, invoice_number: "X-1" },
      },
    ],
  },
  {
    name: "invoices/balance without currency crashes, Wise error on POST",
    env: { WISE_ENABLE: "invoices" },
    routes: [
      get("/v4/profiles/1/balances/2", J({ id: 2 })),
      get("/v4/profiles/1/balances/3", J({ id: 3, currency: "EUR" })),
      post("/v2/profiles/1/acquiring/payment-requests", J({ errors: [{ code: "forbidden", message: "Business only" }] }, 403)),
    ],
    steps: [
      { tool: "create_invoice_draft", args: { profile_id: 1, balance_id: 2, line_items: [LINE], payer: PAYER } },
      { tool: "create_invoice_draft", args: { profile_id: 1, balance_id: 3, line_items: [LINE], payer: PAYER } },
    ],
  },
  // ======================================================================== webhooks
  {
    name: "webhooks/create and delete",
    env: { WISE_ENABLE: "webhooks" },
    routes: [post("/v3/profiles/1/subscriptions", J({ id: "s-1" })), route("DELETE", "/v3/profiles/1/subscriptions/s-1", T("", 204))],
    steps: [
      { tool: "create_webhook_subscription", args: { profile_id: 1, name: "n", trigger_on: "transfers#state-change", url: "http://x.com/h" } },
      { tool: "create_webhook_subscription", args: { profile_id: 1, name: "n", trigger_on: "transfers#state-change", url: "https://x.com/h", version: "3.0.0" } },
      { tool: "delete_webhook_subscription", args: { profile_id: 1, subscription_id: "s-1" } },
      { tool: "delete_webhook_subscription", args: { profile_id: 1, subscription_id: "s-1", confirm: true } },
    ],
  },
  // ======================================================================== recipients
  {
    name: "recipients/create (IBAN masked in audit) and delete",
    env: { WISE_ENABLE: "recipients" },
    routes: [post("/v1/accounts", J({ id: 55, details: { iban: "CH9300762011623852957" } })), route("DELETE", "/v2/accounts/55", J({ id: 55, active: false }))],
    steps: [
      {
        tool: "create_recipient",
        args: {
          profile_id: 1,
          currency: "CHF",
          type: "iban",
          account_holder_name: "Mouser Electronics",
          details: { iban: "CH9300762011623852957", legalType: "BUSINESS", address: { city: "Zürich", postCode: "8000" }, nested: { token: "abc", n: 12345678 } },
          owned_by_customer: "false",
        },
      },
      { tool: "delete_recipient", args: { recipient_id: 55 } },
      { tool: "delete_recipient", args: { recipient_id: 55, confirm: 1 } },
    ],
  },
  {
    name: "recipients/delete checks owner when profile allowlist set",
    env: { WISE_ENABLE: "recipients", WISE_ALLOWED_PROFILE_IDS: "1" },
    routes: [get("/v2/accounts/55", J({ id: 55, profileId: 2 })), get("/v2/accounts/56", J({ id: 56, profileId: 1 })), route("DELETE", "^/v2/accounts/\\d+$", J({}))],
    steps: [{ tool: "delete_recipient", args: { recipient_id: 55, confirm: true } }, { tool: "delete_recipient", args: { recipient_id: 56, confirm: true } }],
  },
  {
    name: "recipients/audit log unwritable: write fails closed",
    env: { WISE_ENABLE: "recipients", WISE_AUDIT_LOG: "{DATA}/blocker/sub/audit.jsonl" },
    files: { "{DATA}/blocker": "x" },
    routes: [post("/v1/accounts", J({ id: 1 }))],
    steps: [{ tool: "create_recipient", args: { profile_id: 1, currency: "EUR", type: "iban", account_holder_name: "Ab", details: {} } }],
  },
  // ======================================================================== quotes
  {
    name: "quotes/create and update",
    env: { WISE_ENABLE: "quotes", WISE_ALLOWED_RECIPIENT_IDS: "5" },
    routes: [post("/v3/profiles/1/quotes", T(QUOTE)), route("PATCH", "/v3/profiles/1/quotes/q-1", T(QUOTE))],
    steps: [
      { tool: "create_quote", args: { profile_id: 1, source_currency: "EUR", target_currency: "CHF" } },
      { tool: "create_quote", args: { profile_id: 1, source_currency: "EUR", target_currency: "CHF", source_amount: 1, target_amount: 1 } },
      { tool: "create_quote", argsRaw: '{"profile_id":1,"source_currency":"EUR","target_currency":"CHF","source_amount":120.50,"target_account":5,"pay_out":"BALANCE"}' },
      { tool: "create_quote", argsRaw: '{"profile_id":1,"source_currency":"EUR","target_currency":"CHF","target_amount":100,"target_account":6}' },
      { tool: "update_quote", args: { profile_id: 1, quote_id: "q-1", target_account: 5, pay_out: "SWIFT_OUR" } },
      { tool: "update_quote", args: { profile_id: 1, quote_id: "q-1", target_account: 5 } },
      { tool: "update_quote", args: { profile_id: 1, quote_id: "q-1", target_account: 7 } },
    ],
  },
  // ======================================================================== transfers (drafts)
  {
    name: "transfers/akrodyn draft happy path",
    env: AKRODYN,
    routes: [
      get("/v3/profiles/1/quotes/q-1", T(QUOTE)),
      post("/v1/transfer-requirements", J([{ type: "transfer", fields: [] }])),
      post("/v1/transfers", T(transferBody({ status: "incoming_payment_waiting" }))),
    ],
    steps: [
      { tool: "validate_transfer_requirements", args: { target_account: 5, quote_uuid: "q-1", details: { reference: "INV-42" } } },
      { tool: "validate_transfer_requirements", args: { target_account: 5, quote_uuid: "q-1" } },
      {
        tool: "create_transfer",
        args: {
          profile_id: 1,
          target_account: 5,
          quote_uuid: "q-1",
          reference: "INV-42",
          customer_transaction_id: "0b8e3a5e-8d3c-4c6f-9a9e-2f1d1c0e7a11",
          transfer_purpose: "verification.transfers.purpose.pay.bills",
          transfer_purpose_sub: "verification.sub.transfers.purpose.pay.interpretation.service",
          invoice_number: "R-2026-118",
          source_of_funds: "verification.source.of.funds.other",
        },
      },
      { tool: "create_transfer", args: { profile_id: 1, target_account: 5, quote_uuid: "q-1", reference: "" } },
    ],
  },
  {
    name: "transfers/draft refusals: cap, foreign quote, no amount, recipient, profile",
    env: { WISE_ENABLE: "transfers", WISE_MAX_AMOUNT_PER_TX: "EUR=100", WISE_ALLOWED_RECIPIENT_IDS: "5", WISE_ALLOWED_PROFILE_IDS: "1" },
    routes: [
      get("/v3/profiles/1/quotes/q-1", T(QUOTE)),
      get("/v3/profiles/1/quotes/q-2", J({ id: "q-2", profile: 9, sourceCurrency: "EUR", sourceAmount: 1 })),
      get("/v3/profiles/1/quotes/q-3", J({ id: "q-3", profile: 1, sourceCurrency: "EUR" })),
      get("/v3/profiles/1/quotes/q-4", J({ id: "q-4", sourceCurrency: "USD", sourceAmount: 1 })),
      get("/v3/profiles/1/quotes/q-5", J([1])),
      post("/v1/transfers", J({ id: 1 })),
    ],
    steps: [
      { tool: "create_transfer", args: { profile_id: 1, target_account: 5, quote_uuid: "q-1" } },
      { tool: "create_transfer", args: { profile_id: 1, target_account: 5, quote_uuid: "q-2" } },
      { tool: "create_transfer", args: { profile_id: 1, target_account: 5, quote_uuid: "q-3" } },
      { tool: "create_transfer", args: { profile_id: 1, target_account: 5, quote_uuid: "q-4" } },
      { tool: "create_transfer", args: { profile_id: 1, target_account: 5, quote_uuid: "q-5" } },
      { tool: "create_transfer", args: { profile_id: 1, target_account: 6, quote_uuid: "q-1" } },
      { tool: "create_transfer", args: { profile_id: 2, target_account: 5, quote_uuid: "q-1" } },
    ],
  },
  {
    name: "transfers/no cap: quote without amount passes; payment approvals error from Wise",
    env: { WISE_ENABLE: "transfers" },
    routes: [
      get("/v3/profiles/1/quotes/q-3", J({ id: "q-3", sourceCurrency: "EUR" })),
      post("/v1/transfers", J({ errors: [{ code: "error.quote.approval", message: "Quote cannot be accepted with this request due to missing approval." }] }, 422)),
    ],
    steps: [{ tool: "create_transfer", args: { profile_id: 1, target_account: 5, quote_uuid: "q-3" } }],
  },
  {
    name: "transfers/cancel with confirm and profile allowlist",
    env: { WISE_ENABLE: "transfers", WISE_ALLOWED_PROFILE_IDS: "1" },
    routes: [get("/v1/transfers/7", T(transferBody())), get("/v1/transfers/8", T(transferBody({ id: 8, business: 2 }))), route("PUT", "^/v1/transfers/\\d+/cancel$", J({ id: 7, status: "cancelled" }))],
    steps: [
      { tool: "cancel_transfer", args: { transfer_id: 7 } },
      { tool: "cancel_transfer", args: { transfer_id: 7, confirm: true } },
      { tool: "cancel_transfer", args: { transfer_id: 8, confirm: true } },
    ],
  },
  // ======================================================================== transfer funding
  {
    name: "funding/prepare + execute, reuse, tamper, wrong action",
    env: { WISE_ENABLE: "transfers,transfer_funding", WISE_MAX_AMOUNT_PER_TX: "EUR=50", WISE_MAX_AMOUNT_PER_DAY: "EUR=100" },
    routes: [
      get("/v1/transfers/7", T(transferBody())),
      post("/v3/profiles/1/transfers/7/payments", T('{"status":"COMPLETED","type":"BALANCE","balanceTransactionId":123}', 201)),
    ],
    steps: [
      { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } },
      { tool: "execute_fund_transfer", args: { profile_id: 1, transfer_id: 7 }, tokenFrom: 0, tamper: "flip-mac" },
      { tool: "execute_fund_transfer", args: { profile_id: 1, transfer_id: 7 }, tokenFrom: 0, tamper: "garbage" },
      { tool: "execute_fund_transfer", args: { profile_id: 1, transfer_id: 7 }, tokenFrom: 0 },
      { tool: "execute_fund_transfer", args: { profile_id: 1, transfer_id: 7 }, tokenFrom: 0 },
      { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } },
      { tool: "execute_balance_move", args: { profile_id: 1, source_balance_id: 1, target_balance_id: 2, amount: 1, currency: "EUR" }, tokenFrom: 5 },
      { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } },
      { tool: "execute_fund_transfer", args: { profile_id: 1, transfer_id: 7 }, tokenFrom: 7 },
      { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } },
    ],
  },
  {
    name: "funding/REJECTED by Wise is an error and not counted",
    env: { WISE_ENABLE: "transfers,transfer_funding", WISE_MAX_AMOUNT_PER_DAY: "EUR=100" },
    routes: [
      get("/v1/transfers/7", T(transferBody())),
      post(
        "/v3/profiles/1/transfers/7/payments",
        J({ status: "REJECTED", errorCode: "balance.payment-option-unavailable", errorMessage: "Insufficient funds" }, 201),
        J({ status: "rejected" }, 201),
      ),
    ],
    steps: [
      { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } },
      { tool: "execute_fund_transfer", args: { profile_id: 1, transfer_id: 7 }, tokenFrom: 0 },
      { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } },
      { tool: "execute_fund_transfer", args: { profile_id: 1, transfer_id: 7 }, tokenFrom: 2 },
    ],
  },
  {
    name: "funding/transfer of another profile, foreign recipient, missing value",
    env: { WISE_ENABLE: "transfers,transfer_funding", WISE_ALLOWED_RECIPIENT_IDS: "6" },
    routes: [
      get("/v1/transfers/7", T(transferBody({ business: 2 }))),
      get("/v1/transfers/8", T(transferBody({ id: 8 }))),
      get("/v1/transfers/9", J({ id: 9, business: 1, targetAccount: 6, sourceCurrency: "EUR" })),
    ],
    steps: [
      { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } },
      { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 8 } },
      { tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 9 } },
    ],
  },
  {
    name: "funding/corrupt daily spend state fails closed",
    env: { WISE_ENABLE: "transfers,transfer_funding", WISE_MAX_AMOUNT_PER_DAY: "EUR=100" },
    files: { "{DATA}/daily-spend.json": "{not json" },
    routes: [get("/v1/transfers/7", T(transferBody()))],
    steps: [{ tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } }],
  },
  {
    name: "funding/unlisted currency is refused by per-currency cap",
    env: { WISE_ENABLE: "transfers,transfer_funding", WISE_MAX_AMOUNT_PER_TX: "CHF=100" },
    routes: [get("/v1/transfers/7", T(transferBody()))],
    steps: [{ tool: "prepare_fund_transfer", args: { profile_id: 1, transfer_id: 7 } }],
  },
  // ======================================================================== batch transfers
  {
    name: "batch/lifecycle",
    env: { WISE_ENABLE: "transfers,batch_transfers", WISE_MAX_AMOUNT_PER_DAY: "*=1000" },
    routes: [
      post("/v3/profiles/1/batch-groups", J({ id: "bg-1", version: 0, status: "NEW", transferIds: [] }, 201)),
      post("/v3/profiles/1/batch-groups/bg-1/transfers", J({ id: 8 })),
      route("PATCH", "/v3/profiles/1/batch-groups/bg-1", J({ id: "bg-1", version: 1, status: "COMPLETED" })),
      get("/v3/profiles/1/batch-groups/bg-1", J({ id: "bg-1", name: "Dez", sourceCurrency: "EUR", transferIds: [8, 7], status: "COMPLETED", version: 1 })),
      get("/v1/transfers/7", T(transferBody())),
      get("/v1/transfers/8", T(transferBody({ id: 8, sourceValue: 2.25 }))),
      post("/v3/profiles/1/batch-payments/bg-1/payments", J({ id: "bg-1", status: "COMPLETED" })),
    ],
    steps: [
      { tool: "create_batch_group", args: { profile_id: 1, source_currency: "EUR", name: "Dez" } },
      { tool: "add_batch_transfer", args: { profile_id: 1, batch_group_id: "bg-1", target_account: 5, quote_uuid: "q-1", reference: "R1" } },
      { tool: "update_batch_group_status", args: { profile_id: 1, batch_group_id: "bg-1", status: "COMPLETED", version: 0 } },
      { tool: "update_batch_group_status", args: { profile_id: 1, batch_group_id: "bg-1", status: "COMPLETED", version: 0, confirm: true } },
      { tool: "prepare_fund_batch_group", args: { profile_id: 1, batch_group_id: "bg-1" } },
      { tool: "execute_fund_batch_group", args: { profile_id: 1, batch_group_id: "bg-1" }, tokenFrom: 4 },
    ],
  },
  {
    name: "batch/empty group and mixed currencies",
    env: { WISE_ENABLE: "transfers,batch_transfers" },
    routes: [
      get("/v3/profiles/1/batch-groups/bg-0", J({ id: "bg-0", sourceCurrency: "EUR", transferIds: [] })),
      get("/v3/profiles/1/batch-groups/bg-2", J({ id: "bg-2", sourceCurrency: "EUR", transferIds: [7, 9] })),
      get("/v1/transfers/7", T(transferBody())),
      get("/v1/transfers/9", T(transferBody({ id: 9, sourceCurrency: "USD" }))),
    ],
    steps: [
      { tool: "prepare_fund_batch_group", args: { profile_id: 1, batch_group_id: "bg-0" } },
      { tool: "prepare_fund_batch_group", args: { profile_id: 1, batch_group_id: "bg-2" } },
    ],
  },
  // ======================================================================== balance moves
  {
    name: "balances/open and close",
    env: { WISE_ENABLE: "balance_moves" },
    routes: [post("/v4/profiles/1/balances", J({ id: 3, currency: "CHF", type: "SAVINGS", name: "Steuern" }, 201)), route("DELETE", "/v4/profiles/1/balances/3", T("", 204)), route("DELETE", "/v4/profiles/1/balances/4", J({ id: 4, visible: false }))],
    steps: [
      { tool: "open_balance", args: { profile_id: 1, currency: "CHF", type: "SAVINGS" } },
      { tool: "open_balance", args: { profile_id: 1, currency: "CHF", type: "SAVINGS", name: "Steuern" } },
      { tool: "open_balance", args: { profile_id: 1, currency: "USD" } },
      { tool: "close_balance", args: { profile_id: 1, balance_id: 3 } },
      { tool: "close_balance", args: { profile_id: 1, balance_id: 3, confirm: true } },
      { tool: "close_balance", args: { profile_id: 1, balance_id: 4, confirm: true } },
    ],
  },
  {
    name: "balances/conversion two-step",
    env: { WISE_ENABLE: "quotes,balance_moves", WISE_MAX_AMOUNT_PER_TX: "EUR=500", WISE_MAX_AMOUNT_PER_DAY: "EUR=500" },
    routes: [
      get("/v3/profiles/1/quotes/q-1", T(QUOTE)),
      get("/v3/profiles/1/quotes/q-9", J({ id: "q-9", sourceCurrency: "EUR" })),
      post("/v2/profiles/1/balance-movements", J({ id: 1, state: "COMPLETED" }, 201)),
    ],
    steps: [
      { tool: "prepare_balance_conversion", args: { profile_id: 1, quote_id: "q-1" } },
      { tool: "execute_balance_conversion", args: { profile_id: 1, quote_id: "q-1" }, tokenFrom: 0 },
      { tool: "prepare_balance_conversion", args: { profile_id: 1, quote_id: "q-9" } },
    ],
  },
  {
    name: "balances/move two-step with float amounts",
    env: { WISE_ENABLE: "balance_moves", WISE_MAX_AMOUNT_PER_DAY: "CHF=1000" },
    routes: [
      get("/v4/profiles/1/balances/1", J({ id: 1, type: "STANDARD", currency: "CHF" })),
      get("/v4/profiles/1/balances/2", J({ id: 2, type: "SAVINGS", name: "Steuern", currency: "CHF" })),
      get("/v4/profiles/1/balances/3", J({ id: 3, type: "STANDARD", currency: "EUR" })),
      post("/v2/profiles/1/balance-movements", J({ id: 2, state: "COMPLETED" }, 201)),
    ],
    steps: [
      { tool: "prepare_balance_move", argsRaw: '{"profile_id":1,"source_balance_id":1,"target_balance_id":2,"amount":250.0,"currency":"CHF"}' },
      { tool: "execute_balance_move", argsRaw: '{"profile_id":1,"source_balance_id":1,"target_balance_id":2,"amount":250.0,"currency":"CHF"}', tokenFrom: 0 },
      { tool: "prepare_balance_move", argsRaw: '{"profile_id":1,"source_balance_id":1,"target_balance_id":2,"amount":0.1,"currency":"CHF"}' },
      { tool: "execute_balance_move", argsRaw: '{"profile_id":1,"source_balance_id":1,"target_balance_id":2,"amount":0.10,"currency":"CHF"}', tokenFrom: 2 },
      { tool: "prepare_balance_move", args: { profile_id: 1, source_balance_id: 1, target_balance_id: 1, amount: 5, currency: "CHF" } },
      { tool: "prepare_balance_move", args: { profile_id: 1, source_balance_id: 1, target_balance_id: 3, amount: 5, currency: "CHF" } },
      { tool: "prepare_balance_move", args: { profile_id: 1, source_balance_id: 1, target_balance_id: 2, amount: 800, currency: "CHF" } },
      { tool: "prepare_balance_move", argsRaw: '{"profile_id":1,"source_balance_id":1,"target_balance_id":2,"amount":1e-7,"currency":"CHF"}' },
    ],
  },
  // ======================================================================== validation through the full stack
  {
    name: "validation/full stack",
    env: { WISE_ENABLE: EVERYTHING },
    routes: [get("/v4/profiles/1/balances", J([]))],
    steps: [
      { tool: "list_balances", argsRaw: '{"profile_id":1.0}' },
      { tool: "list_balances", argsRaw: '{"profile_id":"1"}' },
      { tool: "list_balances", argsRaw: '{"profile_id":0.0}' },
      { tool: "list_balances", argsRaw: '{"profile_id":true}' },
      { tool: "list_balances", argsRaw: '{"profile_id":1,"types":"[\\"SAVINGS\\",\\"X\\"]"}' },
      { tool: "list_balances", argsRaw: '{}' },
      { tool: "list_balances", argsRaw: '{"profile_id":1,"extra":{"ignored":true}}' },
      { tool: "no_such_tool", args: {} },
      { tool: "create_invoice_draft", argsRaw: '{"profile_id":1,"balance_id":2,"line_items":[{"name":"","unit_price":-1,"x":1}],"payer":{"name":"x","email":"bad","address":{"country_iso3_code":"CH"}}}' },
      { tool: "prepare_balance_move", argsRaw: '{"profile_id":1,"source_balance_id":1,"target_balance_id":2,"amount":"nan","currency":"CHF"}' },
      { tool: "execute_fund_transfer", argsRaw: '{"profile_id":1,"transfer_id":7,"confirmation_token":"short"}' },
      { tool: "create_transfer", argsRaw: '{"profile_id":1,"target_account":5,"quote_uuid":"bad uuid!","customer_transaction_id":"nope"}' },
    ],
  },
];

/** Environment variants for tools/list and CLI comparisons. */
export const CONFIG_VARIANTS: Record<string, string>[] = [
  {},
  { WISE_ENABLE: EVERYTHING },
  AKRODYN,
  { WISE_ENABLE: EVERYTHING, WISE_DENY: "transfers" },
  { WISE_ENABLE: EVERYTHING, WISE_READ_ONLY: "true" },
  { WISE_ENABLE: "invoices", WISE_DENY: "*" },
  { WISE_ENABLE: "quotes,recipients", WISE_ALLOWED_PROFILE_IDS: "1", WISE_ALLOWED_RECIPIENT_IDS: "5,4", WISE_MAX_AMOUNT_PER_TX: "EUR=10,usd:20.50", WISE_MAX_AMOUNT_PER_DAY: "1E+3", WISE_SANDBOX: "1", WISE_SCA_PRIVATE_KEY_PATH: "/x.pem" },
  { WISE_API_TOKEN: "" },
];

/** Invalid configurations: both must refuse to start with the same message and exit code. */
export const BAD_CONFIGS: Record<string, string>[] = [
  { WISE_ENABLE: "transfers,bogus" },
  { WISE_ENABLE: "*" },
  { WISE_DENY: "reads" },
  { WISE_READ_ONLY: "maybe" },
  { WISE_SANDBOX: "2" },
  { WISE_ALLOWED_PROFILE_IDS: "1,abc" },
  { WISE_ALLOWED_RECIPIENT_IDS: "1.5" },
  { WISE_MAX_AMOUNT_PER_TX: "Infinity" },
  { WISE_MAX_AMOUNT_PER_TX: "EUR=nan" },
  { WISE_MAX_AMOUNT_PER_TX: "EURO=5" },
  { WISE_MAX_AMOUNT_PER_TX: "EUR=-1" },
  { WISE_MAX_AMOUNT_PER_TX: "EUR=abc" },
  { WISE_MAX_AMOUNT_PER_DAY: "12a" },
  { WISE_TIMEOUT_SECONDS: "0.5" },
  { WISE_TIMEOUT_SECONDS: "abc" },
  { WISE_CONFIRMATION_TTL_SECONDS: "10" },
  { WISE_CONFIRMATION_TTL_SECONDS: "30.5" },
];
