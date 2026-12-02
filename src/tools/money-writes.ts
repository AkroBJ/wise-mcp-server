/**
 * Money-moving tools: transfers, batch transfers and balance moves.
 *
 * Every operation that actually moves funds is split into `prepare_*` (read-only: fetches the
 * real amounts, checks caps and allowlists, returns a summary and a single-use confirmation token)
 * and `execute_*` (consumes the token, re-checks everything against fresh data, then calls Wise).
 */

import crypto from "node:crypto";
import { Decimal } from "../decimal.js";
import { PolicyError, WiseApiError, WiseMcpError } from "../errors.js";
import { Scope } from "../policy.js";
import { PyFloat, isPlainObject, pyStr, pyTruthy } from "../py.js";
import { pyIter } from "./read.js";
import { App, Args, Registrar, ditem, dget, pyInt } from "./common.js";
import { checkDraftCap, consume, prepare, requireConfirm, toDecimal } from "./money.js";

function uuid4(): string {
  return crypto.randomUUID();
}

/** Python `sorted(list)` for the transfer id lists of a batch group (numbers or strings). */
function pySorted(v: unknown[]): unknown[] {
  const nums = v.every((x) => typeof x === "number" || typeof x === "boolean" || x instanceof PyFloat);
  const strs = v.every((x) => typeof x === "string");
  if (!nums && !strs) throw new TypeError("'<' not supported between instances");
  return [...v].sort((a, b) => {
    const x = nums ? Number(a) : (a as string);
    const y = nums ? Number(b) : (b as string);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

export function registerTransfers(reg: Registrar): void {
  const app: App = reg.app;
  const c = app.client;
  const S = Scope.TRANSFERS;
  const SF = Scope.TRANSFER_FUNDING;

  reg.tool(S, "validate_transfer_requirements", { readOnly: true }, async (a: Args) => {
    const data = await c.request("POST", "/v1/transfer-requirements", {
      json: { targetAccount: a.target_account, quoteUuid: a.quote_uuid, details: pyTruthy(a.details) ? a.details : {} },
      tool: "validate_transfer_requirements",
    });
    return { items: data };
  });

  reg.tool(S, "create_transfer", { readOnly: false, destructive: false, idempotent: true }, async (a: Args) => {
    const tool = "create_transfer";
    const profileId = a.profile_id as number;
    app.policy.checkProfile(profileId);
    app.checkRecipient(a.target_account, tool);
    const quote = await c.get(`/v3/profiles/${profileId}/quotes/${a.quote_uuid}`, null, { tool });
    const owner = isPlainObject(quote) ? (quote["profile"] ?? null) : null;
    if (owner !== null && pyInt(owner) !== pyInt(profileId)) {
      app.audit.record("write_blocked", { tool, reason: "quote profile mismatch", quote: a.quote_uuid });
      throw new PolicyError(`Quote ${pyStr(a.quote_uuid)} belongs to profile ${pyStr(owner)}, not to profile ${profileId}`);
    }
    const currency = pyStr(dget(quote, "sourceCurrency"));
    const amount = dget(quote, "sourceAmount");
    checkDraftCap(app, tool, currency, amount !== null ? toDecimal(amount) : null);
    const details: Record<string, unknown> = {};
    if (pyTruthy(a.reference)) details["reference"] = a.reference;
    if (pyTruthy(a.transfer_purpose)) details["transferPurpose"] = a.transfer_purpose;
    if (pyTruthy(a.transfer_purpose_sub)) details["transferPurposeSubTransferPurpose"] = a.transfer_purpose_sub;
    if (pyTruthy(a.invoice_number)) details["transferPurposeInvoiceNumber"] = a.invoice_number;
    if (pyTruthy(a.source_of_funds)) details["sourceOfFunds"] = a.source_of_funds;
    return (await c.request("POST", "/v1/transfers", {
      json: {
        targetAccount: a.target_account,
        quoteUuid: a.quote_uuid,
        customerTransactionId: pyTruthy(a.customer_transaction_id) ? a.customer_transaction_id : uuid4(),
        details,
      },
      tool,
    })) as Record<string, unknown>;
  });

  reg.tool(S, "cancel_transfer", { readOnly: false, destructive: true, idempotent: true }, async (a: Args) => {
    requireConfirm(app, "cancel_transfer", a.confirm as boolean, "This cancels the transfer.");
    if (app.policy.allowedProfileIds !== null) {
      const t = await c.get(`/v1/transfers/${a.transfer_id}`, null, { tool: "cancel_transfer" });
      app.checkTransferProfile(t, { tool: "cancel_transfer", write: true });
    }
    return (await c.request("PUT", `/v1/transfers/${a.transfer_id}/cancel`, { tool: "cancel_transfer" })) as Record<
      string,
      unknown
    >;
  });

  async function transferFacts(
    profileId: number,
    transferId: number,
    tool: string,
  ): Promise<[Record<string, unknown>, string, Decimal]> {
    const t = await c.get(`/v1/transfers/${transferId}`, null, { tool });
    app.checkTransferProfile(t, { tool, profileId, write: true });
    app.checkRecipient(dget(t, "targetAccount"), tool);
    return [t as Record<string, unknown>, pyStr(ditem(t, "sourceCurrency")), toDecimal(ditem(t, "sourceValue"))];
  }

  reg.tool(SF, "prepare_fund_transfer", { readOnly: true }, async (a: Args) => {
    const profileId = a.profile_id as number;
    const transferId = a.transfer_id as number;
    app.policy.checkProfile(profileId);
    const [t, cur, amount] = await transferFacts(profileId, transferId, "prepare_fund_transfer");
    const bound = { profile_id: profileId, transfer_id: transferId, currency: cur, amount: amount.toString() };
    return prepare(
      app,
      "prepare_fund_transfer",
      "execute_fund_transfer",
      bound,
      {
        transfer_id: transferId,
        status: dget(t, "status"),
        target_account: dget(t, "targetAccount"),
        source: `${amount} ${cur}`,
        target: `${pyStr(dget(t, "targetValue"))} ${pyStr(dget(t, "targetCurrency"))}`,
        rate: dget(t, "rate"),
        reference: dget(pyTruthy(dget(t, "details")) ? dget(t, "details") : {}, "reference"),
      },
      { currency: cur, amount },
    );
  });

  reg.tool(
    SF,
    "execute_fund_transfer",
    { readOnly: false, destructive: true, idempotent: false, openWorld: true },
    async (a: Args) => {
      const tool = "execute_fund_transfer";
      const profileId = a.profile_id as number;
      const transferId = a.transfer_id as number;
      return app.moneyLock.run(async () => {
        const [, cur, amount] = await transferFacts(profileId, transferId, tool);
        const bound = { profile_id: profileId, transfer_id: transferId, currency: cur, amount: amount.toString() };
        consume(app, tool, tool, a.confirmation_token as string, bound, { currency: cur, amount });
        const result = (await c.request("POST", `/v3/profiles/${profileId}/transfers/${transferId}/payments`, {
          json: { type: "BALANCE" },
          tool,
        })) as Record<string, unknown>;
        // Wise answers HTTP 201 with status REJECTED (e.g. insufficient funds): not a success.
        if (isPlainObject(result) && pyStr(result["status"] ?? "").toUpperCase() === "REJECTED") {
          const code = result["errorCode"] ?? null;
          app.audit.record("write_rejected", { tool, transfer_id: transferId, error_code: code });
          throw new WiseApiError(201, `Funding REJECTED by Wise: ${pyStr(pyTruthy(result["errorMessage"]) ? result["errorMessage"] : "no reason given")}`, {
            code: pyTruthy(code) ? pyStr(code) : null,
          });
        }
        app.limiter.record(cur, amount);
        return result;
      });
    },
  );
}

export function registerBatch(reg: Registrar): void {
  const app: App = reg.app;
  const c = app.client;
  const S = Scope.BATCH_TRANSFERS;

  reg.tool(S, "create_batch_group", { readOnly: false, destructive: false }, async (a: Args) => {
    return (await c.request("POST", `/v3/profiles/${a.profile_id}/batch-groups`, {
      json: { sourceCurrency: a.source_currency, name: a.name },
      tool: "create_batch_group",
    })) as Record<string, unknown>;
  });

  reg.tool(S, "add_batch_transfer", { readOnly: false, destructive: false, idempotent: true }, async (a: Args) => {
    app.checkRecipient(a.target_account, "add_batch_transfer");
    return (await c.request("POST", `/v3/profiles/${a.profile_id}/batch-groups/${a.batch_group_id}/transfers`, {
      json: {
        targetAccount: a.target_account,
        quoteUuid: a.quote_uuid,
        customerTransactionId: pyTruthy(a.customer_transaction_id) ? a.customer_transaction_id : uuid4(),
        details: pyTruthy(a.reference) ? { reference: a.reference } : {},
      },
      tool: "add_batch_transfer",
    })) as Record<string, unknown>;
  });

  reg.tool(S, "update_batch_group_status", { readOnly: false, destructive: true, idempotent: true }, async (a: Args) => {
    requireConfirm(app, "update_batch_group_status", a.confirm as boolean, `This sets the batch group to ${a.status}.`);
    return (await c.request("PATCH", `/v3/profiles/${a.profile_id}/batch-groups/${a.batch_group_id}`, {
      json: { status: a.status, version: a.version },
      tool: "update_batch_group_status",
    })) as Record<string, unknown>;
  });

  async function batchFacts(
    profileId: unknown,
    batchGroupId: unknown,
    tool: string,
  ): Promise<[Record<string, unknown>, string, Decimal]> {
    const g = await c.get(`/v3/profiles/${profileId}/batch-groups/${batchGroupId}`, null, { tool });
    const rawIds = dget(g, "transferIds");
    const ids = pyIter(pyTruthy(rawIds) ? rawIds : []).map(pyInt);
    if (ids.length === 0) throw new WiseMcpError("Batch group contains no transfers");
    let total = Decimal.zero();
    const currency = pyStr(dget(g, "sourceCurrency"));
    for (const tid of ids) {
      const t = await c.get(`/v1/transfers/${tid}`, null, { tool });
      app.checkRecipient(dget(t, "targetAccount"), tool);
      if (pyStr(dget(t, "sourceCurrency")) !== currency) {
        throw new WiseMcpError("Batch transfers use mixed source currencies; refusing");
      }
      total = total.add(toDecimal(ditem(t, "sourceValue")));
    }
    return [g as Record<string, unknown>, currency, total];
  }

  function transferIdsOf(g: Record<string, unknown>): unknown[] {
    const v = dget(g, "transferIds");
    return pyIter(pyTruthy(v) ? v : []);
  }

  reg.tool(S, "prepare_fund_batch_group", { readOnly: true }, async (a: Args) => {
    app.policy.checkProfile(a.profile_id);
    const [g, cur, total] = await batchFacts(a.profile_id, a.batch_group_id, "prepare_fund_batch_group");
    const bound = {
      profile_id: a.profile_id,
      batch_group_id: a.batch_group_id,
      currency: cur,
      amount: total.toString(),
      transfers: pySorted(transferIdsOf(g)),
    };
    return prepare(
      app,
      "prepare_fund_batch_group",
      "execute_fund_batch_group",
      bound,
      {
        batch_group_id: a.batch_group_id,
        name: dget(g, "name"),
        status: dget(g, "status"),
        transfer_count: transferIdsOf(g).length,
        total: `${total} ${cur}`,
      },
      { currency: cur, amount: total },
    );
  });

  reg.tool(
    S,
    "execute_fund_batch_group",
    { readOnly: false, destructive: true, idempotent: false, openWorld: true },
    async (a: Args) => {
      return app.moneyLock.run(async () => {
        const [g, cur, total] = await batchFacts(a.profile_id, a.batch_group_id, "execute_fund_batch_group");
        const bound = {
          profile_id: a.profile_id,
          batch_group_id: a.batch_group_id,
          currency: cur,
          amount: total.toString(),
          transfers: pySorted(transferIdsOf(g)),
        };
        consume(app, "execute_fund_batch_group", "execute_fund_batch_group", a.confirmation_token as string, bound, {
          currency: cur,
          amount: total,
        });
        const result = (await c.request(
          "POST",
          `/v3/profiles/${a.profile_id}/batch-payments/${a.batch_group_id}/payments`,
          { json: { type: "BALANCE" }, tool: "execute_fund_batch_group" },
        )) as Record<string, unknown>;
        app.limiter.record(cur, total);
        return result;
      });
    },
  );
}

export function registerBalanceMoves(reg: Registrar): void {
  const app: App = reg.app;
  const c = app.client;
  const S = Scope.BALANCE_MOVES;

  reg.tool(S, "open_balance", { readOnly: false, destructive: false }, async (a: Args) => {
    if (a.type === "SAVINGS" && !pyTruthy(a.name)) throw new WiseMcpError("A name is required for a SAVINGS jar");
    const body: Record<string, unknown> = { currency: a.currency, type: a.type };
    if (pyTruthy(a.name)) body["name"] = a.name;
    return (await c.request("POST", `/v4/profiles/${a.profile_id}/balances`, {
      json: body,
      headers: { "X-idempotence-uuid": uuid4() },
      tool: "open_balance",
    })) as Record<string, unknown>;
  });

  reg.tool(S, "close_balance", { readOnly: false, destructive: true, idempotent: true }, async (a: Args) => {
    requireConfirm(app, "close_balance", a.confirm as boolean, "This closes the balance.");
    const result = await c.request("DELETE", `/v4/profiles/${a.profile_id}/balances/${a.balance_id}`, {
      tool: "close_balance",
    });
    return (pyTruthy(result) ? result : { closed: true, balance_id: a.balance_id }) as Record<string, unknown>;
  });

  async function quoteFacts(
    profileId: unknown,
    quoteId: unknown,
    tool: string,
  ): Promise<[Record<string, unknown>, string, Decimal]> {
    const q = await c.get(`/v3/profiles/${profileId}/quotes/${quoteId}`, null, { tool });
    const amount = dget(q, "sourceAmount");
    if (amount === null) throw new WiseMcpError("Quote has no sourceAmount");
    return [q as Record<string, unknown>, pyStr(ditem(q, "sourceCurrency")), toDecimal(amount)];
  }

  reg.tool(S, "prepare_balance_conversion", { readOnly: true }, async (a: Args) => {
    app.policy.checkProfile(a.profile_id);
    const [q, cur, amount] = await quoteFacts(a.profile_id, a.quote_id, "prepare_balance_conversion");
    const bound = { profile_id: a.profile_id, quote_id: a.quote_id, currency: cur, amount: amount.toString() };
    return prepare(
      app,
      "prepare_balance_conversion",
      "execute_balance_conversion",
      bound,
      {
        quote_id: a.quote_id,
        sell: `${amount} ${cur}`,
        buy: `${pyStr(dget(q, "targetAmount"))} ${pyStr(dget(q, "targetCurrency"))}`,
        rate: dget(q, "rate"),
        quote_expires: dget(q, "expirationTime"),
      },
      { currency: cur, amount },
    );
  });

  reg.tool(
    S,
    "execute_balance_conversion",
    { readOnly: false, destructive: true, idempotent: true },
    async (a: Args) => {
      return app.moneyLock.run(async () => {
        const [, cur, amount] = await quoteFacts(a.profile_id, a.quote_id, "execute_balance_conversion");
        const bound = { profile_id: a.profile_id, quote_id: a.quote_id, currency: cur, amount: amount.toString() };
        const key = consume(
          app,
          "execute_balance_conversion",
          "execute_balance_conversion",
          a.confirmation_token as string,
          bound,
          { currency: cur, amount },
        );
        const result = (await c.request("POST", `/v2/profiles/${a.profile_id}/balance-movements`, {
          json: { quoteId: a.quote_id },
          headers: { "X-idempotence-uuid": key },
          tool: "execute_balance_conversion",
        })) as Record<string, unknown>;
        app.limiter.record(cur, amount);
        return result;
      });
    },
  );

  async function moveFacts(
    profileId: unknown,
    source: unknown,
    target: unknown,
    currency: unknown,
    tool: string,
  ): Promise<Record<string, unknown>> {
    if (source === target) throw new WiseMcpError("Source and target balances must differ");
    const s = await c.get(`/v4/profiles/${profileId}/balances/${source}`, null, { tool });
    const t = await c.get(`/v4/profiles/${profileId}/balances/${target}`, null, { tool });
    if (dget(s, "currency") !== currency || dget(t, "currency") !== currency) {
      throw new WiseMcpError("Both balances must be in the move currency; use a conversion otherwise");
    }
    const label = (b: unknown) => pyStr(pyTruthy(dget(b, "name")) ? dget(b, "name") : dget(b, "currency"));
    return {
      from: `${pyStr(dget(s, "type"))} ${label(s)} (#${source})`,
      to: `${pyStr(dget(t, "type"))} ${label(t)} (#${target})`,
    };
  }

  reg.tool(S, "prepare_balance_move", { readOnly: true }, async (a: Args) => {
    app.policy.checkProfile(a.profile_id);
    const facts = await moveFacts(a.profile_id, a.source_balance_id, a.target_balance_id, a.currency, "prepare_balance_move");
    const value = toDecimal(a.amount);
    const bound = {
      profile_id: a.profile_id,
      source: a.source_balance_id,
      target: a.target_balance_id,
      currency: a.currency,
      amount: value.toString(),
    };
    return prepare(
      app,
      "prepare_balance_move",
      "execute_balance_move",
      bound,
      { ...facts, amount: `${value} ${a.currency}` },
      { currency: a.currency as string, amount: value },
    );
  });

  reg.tool(S, "execute_balance_move", { readOnly: false, destructive: true, idempotent: true }, async (a: Args) => {
    return app.moneyLock.run(async () => {
      await moveFacts(a.profile_id, a.source_balance_id, a.target_balance_id, a.currency, "execute_balance_move");
      const value = toDecimal(a.amount);
      const bound = {
        profile_id: a.profile_id,
        source: a.source_balance_id,
        target: a.target_balance_id,
        currency: a.currency,
        amount: value.toString(),
      };
      const key = consume(app, "execute_balance_move", "execute_balance_move", a.confirmation_token as string, bound, {
        currency: a.currency as string,
        amount: value,
      });
      const result = (await c.request("POST", `/v2/profiles/${a.profile_id}/balance-movements`, {
        json: {
          sourceBalanceId: a.source_balance_id,
          targetBalanceId: a.target_balance_id,
          amount: { value: a.amount, currency: a.currency },
        },
        headers: { "X-idempotence-uuid": key },
        tool: "execute_balance_move",
      })) as Record<string, unknown>;
      app.limiter.record(a.currency as string, value);
      return result;
    });
  });
}
