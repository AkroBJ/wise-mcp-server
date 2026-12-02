/** Read-only tools (scope: read). GET requests only. */

import { WiseMcpError } from "../errors.js";
import { daysBetween, iso, parseDt } from "../isodate.js";
import { Scope } from "../policy.js";
import { PyFloat, isPlainObject, pyOr } from "../py.js";
import { App, Args, Registrar, dget, items, sortedDict } from "./common.js";

export const MAX_STATEMENT_DAYS = 469;

/** Python `d.get(key, default)`: the default only when the key is missing. */
export function getDefault(d: Record<string, unknown>, key: string, dflt: unknown): unknown {
  return key in d ? d[key] : dflt;
}

/** Python `for x in value` over a JSON value (list items, str chars, dict keys; else TypeError). */
export function pyIter(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return Array.from(value);
  if (isPlainObject(value)) return Object.keys(value);
  throw new TypeError("object is not iterable");
}

/** Python `x in set_of_ints` (1 == 1.0 == True in Python). */
export function inIntSet(set: ReadonlySet<number>, v: unknown): boolean {
  if (typeof v === "boolean") return set.has(v ? 1 : 0);
  if (v instanceof PyFloat) return Number.isInteger(v.value) && set.has(v.value);
  if (typeof v === "number") return set.has(v);
  return false;
}

/** Split account details into ACTIVE (real coordinates) and not-yet-opened currencies. */
export function summarizeAccountDetails(data: unknown, includeAvailable: boolean): Record<string, unknown> {
  const active: Record<string, unknown>[] = [];
  const available: Record<string, unknown>[] = [];
  for (const entry of Array.isArray(data) ? data : []) {
    const currency = dget(pyOr(dget(entry, "currency"), {}), "code");
    const status = dget(entry, "status");
    if (status === "ACTIVE") {
      active.push({
        id: dget(entry, "id"),
        currency,
        balanceId: dget(entry, "balanceId"),
        title: dget(entry, "title"),
        status,
        deprecated: dget(entry, "deprecated"),
        receiveOptions: pyIter(pyOr(dget(entry, "receiveOptions"), []))
          .filter(isPlainObject)
          .map((opt) => ({
            type: dget(opt, "type"),
            title: dget(opt, "title"),
            details: pyIter(pyOr(dget(opt, "details"), []))
              .filter(isPlainObject)
              .map((d) => ({ title: dget(d, "title"), body: dget(d, "body") })),
          })),
      });
    } else {
      available.push({ currency, status, title: dget(entry, "title") });
    }
  }
  const out: Record<string, unknown> = {
    active_count: active.length,
    active,
    note:
      "Only ACTIVE entries contain usable bank coordinates. AVAILABLE entries are " +
      "currencies that can be opened but are not yet: their numbers are masked by Wise and " +
      "must not be shared as payment details.",
  };
  if (includeAvailable) out["not_opened"] = available;
  else out["not_opened_count"] = available.length;
  return out;
}

export function register(reg: Registrar): void {
  const app: App = reg.app;
  const c = app.client;
  const S = Scope.READ;
  const RO = { readOnly: true };

  // --- meta -----------------------------------------------------------------------------
  reg.tool(S, "get_permissions", RO, async () => {
    const d = app.policy.describe();
    d["registered_tools"] = sortedDict(app.registeredTools);
    const rec = app.settings.allowedRecipientIds;
    d["allowed_recipient_ids"] = rec && rec.size > 0 ? [...rec].sort((a, b) => a - b) : null;
    d["max_amount_per_tx"] = Object.fromEntries([...(app.settings.maxAmountPerTx ?? new Map())].map(([k, v]) => [k, v.toString()]));
    d["max_amount_per_day"] = Object.fromEntries([...(app.settings.maxAmountPerDay ?? new Map())].map(([k, v]) => [k, v.toString()]));
    d["environment"] = app.settings.sandbox ? "sandbox" : "production";
    return d;
  });

  // --- profiles -------------------------------------------------------------------------
  reg.tool(S, "list_profiles", RO, async () => {
    const data = await c.get("/v2/profiles", null, { tool: "list_profiles" });
    const allowed = app.policy.allowedProfileIds;
    const profiles = (Array.isArray(data) ? data : [])
      .filter((p) => allowed === null || inIntSet(allowed, dget(p, "id")))
      .map((p) => ({
        id: dget(p, "id"),
        type: dget(p, "type"),
        fullName: pyOr(dget(p, "fullName"), dget(p, "businessName")),
        businessName: dget(p, "businessName"),
        currentState: dget(p, "currentState"),
      }));
    return items(profiles);
  });

  reg.tool(S, "get_profile", RO, async (a: Args) => {
    return (await c.get(`/v2/profiles/${a.profile_id}`, null, { tool: "get_profile" })) as Record<string, unknown>;
  });

  reg.tool(S, "get_current_user", RO, async () => {
    return (await c.get("/v1/me", null, { tool: "get_current_user" })) as Record<string, unknown>;
  });

  // --- balances -------------------------------------------------------------------------
  reg.tool(S, "list_balances", RO, async (a: Args) => {
    const data = await c.get(
      `/v4/profiles/${a.profile_id}/balances`,
      { types: (a.types as string[]).join(",") },
      { tool: "list_balances" },
    );
    return items(data);
  });

  reg.tool(S, "get_balance", RO, async (a: Args) => {
    return (await c.get(`/v4/profiles/${a.profile_id}/balances/${a.balance_id}`, null, {
      tool: "get_balance",
    })) as Record<string, unknown>;
  });

  reg.tool(S, "get_total_funds", RO, async (a: Args) => {
    return (await c.get(`/v1/profiles/${a.profile_id}/total-funds/${a.currency}`, null, {
      tool: "get_total_funds",
    })) as Record<string, unknown>;
  });

  reg.tool(S, "get_balance_capacity", RO, async (a: Args) => {
    return (await c.get(
      `/v1/profiles/${a.profile_id}/balance-capacity`,
      { currency: a.currency },
      { tool: "get_balance_capacity" },
    )) as Record<string, unknown>;
  });

  // --- account details --------------------------------------------------------------------
  reg.tool(S, "get_account_details", RO, async (a: Args) => {
    const data = await c.get(`/v1/profiles/${a.profile_id}/account-details`, null, { tool: "get_account_details" });
    return summarizeAccountDetails(data, a.include_not_opened as boolean);
  });

  reg.tool(S, "list_account_details_orders", RO, async (a: Args) => {
    const data = await c.get(
      `/v3/profiles/${a.profile_id}/account-details-orders`,
      { currency: a.currency },
      { tool: "list_account_details_orders" },
    );
    return items(data);
  });

  reg.tool(S, "get_multi_currency_account", RO, async (a: Args) => {
    const mca = await c.get(`/v4/profiles/${a.profile_id}/multi-currency-account`, null, {
      tool: "get_multi_currency_account",
    });
    const base = `/v2/borderless-accounts-configuration/profiles/${a.profile_id}`;
    const available = await c.get(`${base}/available-currencies`, null, { tool: "get_multi_currency_account" });
    const payin = await c.get(`${base}/payin-currencies`, null, { tool: "get_multi_currency_account" });
    return { account: mca, balance_currencies: available, payin_currencies: payin };
  });

  // --- activities & statements ----------------------------------------------------------
  reg.tool(S, "list_activities", RO, async (a: Args) => {
    const params = {
      monetaryResourceType: a.monetary_resource_type,
      status: a.status,
      since: iso(a.since as string | null),
      until: iso(a.until as string | null, { end: true }),
      nextCursor: a.cursor,
      size: a.size,
    };
    const data = await c.get(`/v1/profiles/${a.profile_id}/activities`, params, { tool: "list_activities" });
    const acts = isPlainObject(data) ? getDefault(data, "activities", []) : [];
    return items(acts, { next_cursor: isPlainObject(data) ? (data["cursor"] ?? null) : null });
  });

  reg.tool(S, "get_balance_statement", RO, async (a: Args) => {
    const start = iso(a.interval_start as string);
    const end = iso(a.interval_end as string, { end: true });
    if (!start || !end) throw new Error("assert start and end");
    if (daysBetween(parseDt(start), parseDt(end)) > MAX_STATEMENT_DAYS) {
      throw new WiseMcpError(`Statement period cannot exceed ${MAX_STATEMENT_DAYS} days`);
    }
    if (parseDt(end).us < parseDt(start).us) throw new WiseMcpError("interval_end must be after interval_start");
    return (await c.get(
      `/v1/profiles/${a.profile_id}/balance-statements/${a.balance_id}/statement.json`,
      {
        currency: a.currency,
        intervalStart: start,
        intervalEnd: end,
        type: a.statement_type,
        statementLocale: a.locale,
      },
      { tool: "get_balance_statement" },
    )) as Record<string, unknown>;
  });

  // --- transfers ------------------------------------------------------------------------
  reg.tool(S, "list_transfers", RO, async (a: Args) => {
    const data = await c.get(
      "/v1/transfers",
      {
        profile: a.profile_id,
        status: a.status,
        createdDateStart: iso(a.created_date_start as string | null),
        createdDateEnd: iso(a.created_date_end as string | null, { end: true }),
        limit: a.limit,
        offset: a.offset,
      },
      { tool: "list_transfers" },
    );
    return items(data, { limit: a.limit, offset: a.offset });
  });

  /** These endpoints have no profile in the path: verify ownership when an allowlist is set. */
  async function guardTransfer(transferId: unknown, tool: string): Promise<void> {
    if (app.policy.allowedProfileIds === null) return;
    app.checkTransferProfile(await c.get(`/v1/transfers/${transferId}`, null, { tool }), { tool });
  }

  reg.tool(S, "get_transfer", RO, async (a: Args) => {
    const result = (await c.get(`/v1/transfers/${a.transfer_id}`, null, { tool: "get_transfer" })) as Record<
      string,
      unknown
    >;
    app.checkTransferProfile(result, { tool: "get_transfer" });
    return result;
  });

  reg.tool(S, "list_transfer_payments", RO, async (a: Args) => {
    await guardTransfer(a.transfer_id, "list_transfer_payments");
    return items(await c.get(`/v1/transfers/${a.transfer_id}/payments`, null, { tool: "list_transfer_payments" }));
  });

  reg.tool(S, "get_delivery_estimate", RO, async (a: Args) => {
    await guardTransfer(a.transfer_id, "get_delivery_estimate");
    return (await c.get(`/v1/delivery-estimates/${a.transfer_id}`, null, {
      tool: "get_delivery_estimate",
    })) as Record<string, unknown>;
  });

  // --- recipients -----------------------------------------------------------------------
  reg.tool(S, "list_recipients", RO, async (a: Args) => {
    const data = await c.get(
      "/v2/accounts",
      { profileId: a.profile_id, currency: a.currency, size: a.size, seekPosition: a.seek_position },
      { tool: "list_recipients" },
    );
    const content = isPlainObject(data) ? getDefault(data, "content", []) : data;
    return items(content, { next_seek_position: isPlainObject(data) ? (data["seekPositionForNext"] ?? null) : null });
  });

  reg.tool(S, "get_recipient", RO, async (a: Args) => {
    const result = (await c.get(`/v2/accounts/${a.recipient_id}`, null, { tool: "get_recipient" })) as Record<
      string,
      unknown
    >;
    app.checkRecipientProfile(result, { tool: "get_recipient" });
    return result;
  });

  reg.tool(S, "get_account_requirements", RO, async (a: Args) => {
    const data = await c.get(
      "/v1/account-requirements",
      { source: a.source_currency, target: a.target_currency, sourceAmount: a.source_amount },
      { tool: "get_account_requirements" },
    );
    return items(data);
  });

  // --- rates, currencies, pricing ---------------------------------------------------------
  reg.tool(S, "get_exchange_rate", RO, async (a: Args) => {
    const data = await c.get(
      "/v1/rates",
      { source: a.source, target: a.target, time: iso(a.time as string | null) },
      { tool: "get_exchange_rate" },
    );
    return items(data);
  });

  reg.tool(S, "get_rate_history", RO, async (a: Args) => {
    const data = await c.get(
      "/v1/rates",
      {
        source: a.source,
        target: a.target,
        from: iso(a.start as string),
        to: iso(a.end as string, { end: true }),
        group: a.group,
      },
      { tool: "get_rate_history" },
    );
    return items(data);
  });

  reg.tool(S, "list_currencies", RO, async () => {
    return items(await c.get("/v1/currencies", null, { tool: "list_currencies" }));
  });

  reg.tool(S, "compare_prices", { readOnly: true, openWorld: true }, async (a: Args) => {
    return (await c.get(
      "/v4/comparisons",
      { sourceCurrency: a.source_currency, targetCurrency: a.target_currency, sendAmount: a.send_amount },
      { tool: "compare_prices" },
    )) as Record<string, unknown>;
  });

  reg.tool(S, "get_quote", RO, async (a: Args) => {
    return (await c.get(`/v3/profiles/${a.profile_id}/quotes/${a.quote_id}`, null, { tool: "get_quote" })) as Record<
      string,
      unknown
    >;
  });

  // --- invoices / payment requests (read) -----------------------------------------------
  reg.tool(S, "list_payment_requests", RO, async (a: Args) => {
    const data = await c.get(
      `/v2/profiles/${a.profile_id}/acquiring/payment-requests`,
      { status: a.status, nextCursor: a.cursor },
      { tool: "list_payment_requests" },
    );
    const content = isPlainObject(data) ? getDefault(data, "content", []) : data;
    return items(content, { next_cursor: isPlainObject(data) ? (data["nextCursor"] ?? null) : null });
  });

  reg.tool(S, "get_payment_request", RO, async (a: Args) => {
    return (await c.get(`/v2/profiles/${a.profile_id}/acquiring/payment-requests/${a.payment_request_id}`, null, {
      tool: "get_payment_request",
    })) as Record<string, unknown>;
  });

  reg.tool(S, "get_invoice_currency_options", RO, async (a: Args) => {
    return (await c.get(`/v1/profiles/${a.profile_id}/acquiring/requesting-configuration/currency-options`, null, {
      tool: "get_invoice_currency_options",
    })) as Record<string, unknown>;
  });

  // --- webhooks & batch groups (read) ---------------------------------------------------
  reg.tool(S, "list_webhook_subscriptions", RO, async (a: Args) => {
    return items(await c.get(`/v3/profiles/${a.profile_id}/subscriptions`, null, { tool: "list_webhook_subscriptions" }));
  });

  reg.tool(S, "get_batch_group", RO, async (a: Args) => {
    return (await c.get(`/v3/profiles/${a.profile_id}/batch-groups/${a.batch_group_id}`, null, {
      tool: "get_batch_group",
    })) as Record<string, unknown>;
  });

}
