/** Webhook (scope: webhooks), recipient (scope: recipients) and quote (scope: quotes) write tools. */

import { WiseMcpError } from "../errors.js";
import { Scope } from "../policy.js";
import { pyTruthy } from "../py.js";
import { Args, Registrar } from "./common.js";
import { requireConfirm } from "./money.js";

export function registerWebhooks(reg: Registrar): void {
  const app = reg.app;
  const c = app.client;
  const S = Scope.WEBHOOKS;

  reg.tool(
    S,
    "create_webhook_subscription",
    { readOnly: false, destructive: false, openWorld: true },
    async (a: Args) => {
      return (await c.request("POST", `/v3/profiles/${a.profile_id}/subscriptions`, {
        json: { name: a.name, trigger_on: a.trigger_on, delivery: { version: a.version, url: a.url } },
        tool: "create_webhook_subscription",
      })) as Record<string, unknown>;
    },
  );

  reg.tool(S, "delete_webhook_subscription", { readOnly: false, destructive: true, idempotent: true }, async (a: Args) => {
    requireConfirm(app, "delete_webhook_subscription", a.confirm as boolean, "This deletes the subscription.");
    await c.request("DELETE", `/v3/profiles/${a.profile_id}/subscriptions/${a.subscription_id}`, {
      tool: "delete_webhook_subscription",
    });
    return { deleted: true, subscription_id: a.subscription_id };
  });
}

export function registerRecipients(reg: Registrar): void {
  const app = reg.app;
  const c = app.client;
  const S = Scope.RECIPIENTS;

  reg.tool(S, "create_recipient", { readOnly: false, destructive: false }, async (a: Args) => {
    return (await c.request("POST", "/v1/accounts", {
      json: {
        profile: a.profile_id,
        currency: a.currency,
        type: a.type,
        accountHolderName: a.account_holder_name,
        ownedByCustomer: a.owned_by_customer,
        details: a.details,
      },
      tool: "create_recipient",
    })) as Record<string, unknown>;
  });

  reg.tool(S, "delete_recipient", { readOnly: false, destructive: true, idempotent: true }, async (a: Args) => {
    requireConfirm(app, "delete_recipient", a.confirm as boolean, "This deactivates the recipient.");
    if (app.policy.allowedProfileIds !== null) {
      const account = await c.get(`/v2/accounts/${a.recipient_id}`, null, { tool: "delete_recipient" });
      app.checkRecipientProfile(account, { tool: "delete_recipient", write: true });
    }
    await c.request("DELETE", `/v2/accounts/${a.recipient_id}`, { tool: "delete_recipient" });
    return { deactivated: true, recipient_id: a.recipient_id };
  });
}

export function registerQuotes(reg: Registrar): void {
  const app = reg.app;
  const c = app.client;
  const S = Scope.QUOTES;

  reg.tool(S, "create_quote", { readOnly: false, destructive: false }, async (a: Args) => {
    if ((a.source_amount === null) === (a.target_amount === null)) {
      throw new WiseMcpError("Provide exactly one of source_amount or target_amount");
    }
    app.checkRecipient(a.target_account, "create_quote");
    const body: Record<string, unknown> = { sourceCurrency: a.source_currency, targetCurrency: a.target_currency };
    if (a.source_amount !== null) body["sourceAmount"] = a.source_amount;
    if (a.target_amount !== null) body["targetAmount"] = a.target_amount;
    if (a.target_account !== null) body["targetAccount"] = a.target_account;
    if (a.pay_out !== null) body["payOut"] = a.pay_out;
    return (await c.request("POST", `/v3/profiles/${a.profile_id}/quotes`, { json: body, tool: "create_quote" })) as Record<
      string,
      unknown
    >;
  });

  reg.tool(S, "update_quote", { readOnly: false, destructive: false, idempotent: true }, async (a: Args) => {
    app.checkRecipient(a.target_account, "update_quote");
    const body: Record<string, unknown> = { targetAccount: a.target_account };
    if (pyTruthy(a.pay_out)) body["payOut"] = a.pay_out;
    return (await c.request("PATCH", `/v3/profiles/${a.profile_id}/quotes/${a.quote_id}`, {
      json: body,
      headers: { "Content-Type": "application/merge-patch+json" },
      tool: "update_quote",
    })) as Record<string, unknown>;
  });
}
