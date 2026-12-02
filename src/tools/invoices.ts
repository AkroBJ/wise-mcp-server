/** Invoice tools (scope: invoices). Receive-only: these never move money out. */

import { PyDateTime, addDays, formatUtcMillis, nowDt, parseDt } from "../isodate.js";
import { Scope } from "../policy.js";
import { pyStr, pyTruthy } from "../py.js";
import { App, Args, Registrar, ditem, dget } from "./common.js";
import { requireConfirm } from "./money.js";

export const DEFAULT_PAYMENT_METHODS: readonly string[] = ["BANK_TRANSFER"];

interface InvoiceTax {
  name: string;
  percentage: unknown;
  behaviour: string;
}
interface InvoiceLine {
  name: string;
  unit_price: unknown;
  quantity: number;
  tax: InvoiceTax | null;
}
interface PayerAddress {
  country_iso3_code: string;
  first_line: string | null;
}
interface Payer {
  name: string;
  email: string | null;
  address: PayerAddress | null;
  locale: string;
}

function ts(value: PyDateTime): string {
  return formatUtcMillis(value);
}

/** Python `_norm`: date-only values mean 12:00 UTC. */
function norm(value: string | null | undefined, dflt: PyDateTime): string {
  if (!value) return ts(dflt);
  return ts(parseDt(value, "T12:00:00+00:00"));
}

export function buildInvoiceBody(opts: {
  balanceId: number;
  currency: string;
  dueAt: string;
  issueDate: string;
  lineItems: InvoiceLine[];
  payer: Payer | null;
  invoiceNumber: unknown;
  message: string | null;
  paymentMethods?: string[] | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    requestType: "INVOICE",
    // Verified on production: "ACCOUNT_DETAILS" is rejected with 400 bad-request by the PUT;
    // accepted values are BANK_TRANSFER and PAY_WITH_WISE.
    selectedPaymentMethods: [...(opts.paymentMethods && opts.paymentMethods.length ? opts.paymentMethods : DEFAULT_PAYMENT_METHODS)],
    balanceId: opts.balanceId,
    dueAt: opts.dueAt,
    issueDate: opts.issueDate,
    lineItems: opts.lineItems.map((li) => ({
      name: li.name,
      unitPrice: { value: li.unit_price, currency: opts.currency },
      quantity: li.quantity,
      ...(li.tax ? { tax: { name: li.tax.name, percentage: li.tax.percentage, behaviour: li.tax.behaviour } } : {}),
    })),
  };
  if (pyTruthy(opts.invoiceNumber)) body["invoiceNumber"] = opts.invoiceNumber;
  if (opts.message) body["message"] = opts.message;
  if (opts.payer) {
    const p: Record<string, unknown> = { name: opts.payer.name, locale: opts.payer.locale };
    if (opts.payer.email) p["email"] = opts.payer.email;
    if (opts.payer.address) {
      p["address"] = {
        countryIso3Code: opts.payer.address.country_iso3_code.toUpperCase(),
        ...(opts.payer.address.first_line ? { firstLine: opts.payer.address.first_line } : {}),
      };
    }
    body["payer"] = p;
  }
  return body;
}

export function register(reg: Registrar): void {
  const app: App = reg.app;
  const c = app.client;
  const S = Scope.INVOICES;

  async function currencyOf(profileId: unknown, balanceId: unknown, tool: string): Promise<string> {
    const bal = await c.get(`/v4/profiles/${profileId}/balances/${balanceId}`, null, { tool });
    return pyStr(ditem(bal, "currency"));
  }

  reg.tool(S, "create_invoice_draft", { readOnly: false, destructive: false, idempotent: false }, async (a: Args) => {
    const tool = "create_invoice_draft";
    const currency = await currencyOf(a.profile_id, a.balance_id, tool);
    const now = nowDt();
    const issue = norm(a.issue_date as string | null, now);
    const due = ts(addDays(now, a.due_days as number));
    const base = `/v2/profiles/${a.profile_id}/acquiring/payment-requests`;
    const empty = await c.request("POST", base, {
      json: {
        requestType: "INVOICE",
        selectedPaymentMethods: [],
        balanceId: a.balance_id,
        dueAt: due,
        issueDate: issue,
        lineItems: [],
      },
      tool,
    });
    const prId = ditem(empty, "id");
    const number = pyTruthy(a.invoice_number)
      ? a.invoice_number
      : dget(pyTruthy(dget(empty, "invoice")) ? dget(empty, "invoice") : {}, "invoiceNumber");
    const body = buildInvoiceBody({
      balanceId: a.balance_id as number,
      currency,
      dueAt: due,
      issueDate: issue,
      lineItems: a.line_items as InvoiceLine[],
      payer: a.payer as Payer,
      invoiceNumber: number,
      message: a.message as string | null,
      paymentMethods: [...(a.payment_methods as string[])],
    });
    const filled = await c.request("PUT", `${base}/${pyStr(prId)}`, { json: body, tool });
    return {
      status: dget(filled, "status"),
      payment_request_id: prId,
      invoice: filled,
      next_step: "Review the draft, then call publish_invoice with confirm=true.",
    };
  });

  reg.tool(S, "update_invoice_draft", { readOnly: false, destructive: true, idempotent: true }, async (a: Args) => {
    const tool = "update_invoice_draft";
    const currency = await currencyOf(a.profile_id, a.balance_id, tool);
    const now = nowDt();
    const body = buildInvoiceBody({
      balanceId: a.balance_id as number,
      currency,
      dueAt: norm(a.due_date as string, now),
      issueDate: norm(a.issue_date as string | null, now),
      lineItems: a.line_items as InvoiceLine[],
      payer: a.payer as Payer,
      invoiceNumber: a.invoice_number,
      message: a.message as string | null,
      paymentMethods: [...(a.payment_methods as string[])],
    });
    return (await c.request("PUT", `/v2/profiles/${a.profile_id}/acquiring/payment-requests/${a.payment_request_id}`, {
      json: body,
      tool,
    })) as Record<string, unknown>;
  });

  reg.tool(
    S,
    "publish_invoice",
    { readOnly: false, destructive: true, idempotent: true, openWorld: true },
    async (a: Args) => {
      requireConfirm(app, "publish_invoice", a.confirm as boolean, "Publishing an invoice makes it payable.");
      return (await c.request(
        "PUT",
        `/v2/profiles/${a.profile_id}/acquiring/payment-requests/${a.payment_request_id}/status`,
        { json: { status: "PUBLISHED" }, tool: "publish_invoice" },
      )) as Record<string, unknown>;
    },
  );

  reg.tool(
    S,
    "cancel_invoice",
    { readOnly: false, destructive: true, idempotent: true, openWorld: true },
    async (a: Args) => {
      requireConfirm(app, "cancel_invoice", a.confirm as boolean, "Cancelling invalidates the invoice payment link.");
      return (await c.request(
        "PUT",
        `/v2/profiles/${a.profile_id}/acquiring/payment-requests/${a.payment_request_id}/status`,
        { json: { status: "INVALIDATED" }, tool: "cancel_invoice" },
      )) as Record<string, unknown>;
    },
  );
}
