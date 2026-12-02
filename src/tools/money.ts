/** Helpers for money-moving tools: two-step confirmation, caps and auditing of local refusals. */

import crypto from "node:crypto";
import { Decimal } from "../decimal.js";
import { ConfirmationError, LimitError, PolicyError } from "../errors.js";
import { App } from "./common.js";

export function toDecimal(value: unknown): Decimal {
  return Decimal.fromPy(value);
}

/** Python `uuid.uuid5(uuid.NAMESPACE_URL, name)`. */
export function uuid5Url(name: string): string {
  const ns = Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex");
  const hash = crypto.createHash("sha1").update(Buffer.concat([ns, Buffer.from(name, "utf-8")])).digest();
  const b = Buffer.from(hash.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Check caps, issue a confirmation token and return what the user must review. */
export function prepare(
  app: App,
  tool: string,
  action: string,
  bound: Record<string, unknown>,
  summary: Record<string, unknown>,
  opts: { currency: string; amount: Decimal },
): Record<string, unknown> {
  const { currency, amount } = opts;
  try {
    app.limiter.check(currency, amount);
  } catch (exc) {
    if (exc instanceof LimitError) {
      app.audit.record("write_blocked", { tool, reason: exc.message, currency, amount: amount.toString() });
    }
    throw exc;
  }
  const [token, expires] = app.confirmations.issue(action, bound);
  app.audit.record("confirmation_issued", { tool, action, currency, amount: amount.toString() });
  return {
    summary: { ...summary },
    amount: amount.toString(),
    currency,
    confirmation_token: token,
    expires_at_epoch: expires,
    next_step:
      `Show this summary to the user. Only after explicit approval, call ` +
      `${action} with the same arguments and this confirmation_token (single use, ` +
      `expires in ${app.confirmations.ttl}s).`,
  };
}

/** Verify the token and the caps again. Returns a deterministic idempotency key. */
export function consume(
  app: App,
  tool: string,
  action: string,
  token: string,
  bound: Record<string, unknown>,
  opts: { currency: string; amount: Decimal },
): string {
  const { currency, amount } = opts;
  let nonce: string;
  try {
    nonce = app.confirmations.consume(token, action, bound);
    app.limiter.check(currency, amount);
  } catch (exc) {
    if (exc instanceof ConfirmationError || exc instanceof LimitError || exc instanceof PolicyError) {
      app.audit.record("write_blocked", { tool, reason: exc.message, currency, amount: amount.toString() });
    }
    throw exc;
  }
  return uuid5Url(`wise-mcp:${action}:${nonce}`);
}

/** Apply WISE_MAX_AMOUNT_PER_TX to an unfunded transfer draft (no daily accounting: nothing moves). */
export function checkDraftCap(app: App, tool: string, currency: string, amount: Decimal | null): void {
  try {
    if (amount === null) {
      if (app.settings.maxAmountPerTx !== null) {
        throw new LimitError("Quote has no sourceAmount; cannot check WISE_MAX_AMOUNT_PER_TX (fail closed)");
      }
      return;
    }
    app.limiter.checkPerTx(currency, amount);
  } catch (exc) {
    if (exc instanceof LimitError) {
      app.audit.record("write_blocked", {
        tool,
        reason: exc.message,
        currency,
        amount: amount === null ? "None" : amount.toString(),
      });
    }
    throw exc;
  }
}

export function requireConfirm(app: App, tool: string, confirm: boolean, what: string): void {
  if (!confirm) {
    app.audit.record("write_blocked", { tool, reason: "confirm=false" });
    throw new ConfirmationError(`${what} Re-run with confirm=true once the user has explicitly approved.`);
  }
}
