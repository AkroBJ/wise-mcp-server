/**
 * Two-step confirmation tokens for money-moving operations.
 *
 * `issue()` returns a short-lived, single-use token bound (via HMAC-SHA256) to an action name
 * and the exact canonical parameters. `consume()` verifies and burns it. The HMAC key is random
 * per server process, so tokens never survive a restart and cannot be forged by the client.
 */

import crypto from "node:crypto";
import { ConfirmationError } from "./errors.js";
import { pyJsonDumps, pyStr } from "./py.js";

function b64(data: Buffer): string {
  return data.toString("base64url");
}

function unb64(data: string): Buffer {
  if (!/^[A-Za-z0-9_-]*$/.test(data) || data.length % 4 === 1) throw new SyntaxError("bad base64");
  return Buffer.from(data, "base64url");
}

/** sha256 of the canonical JSON (sorted keys, compact, ASCII) of the bound parameters. */
export function paramsDigest(params: Record<string, unknown>): string {
  const canonical = pyJsonDumps(params, { sortKeys: true, separators: [",", ":"], ensureAscii: true });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export class ConfirmationManager {
  readonly ttl: number;
  private readonly key: Buffer;
  private readonly clock: () => number;
  private readonly used = new Map<string, number>();

  constructor(ttlSeconds = 300, opts: { key?: Buffer; clock?: () => number } = {}) {
    this.ttl = ttlSeconds;
    this.key = opts.key && opts.key.length > 0 ? opts.key : crypto.randomBytes(32);
    this.clock = opts.clock ?? (() => Date.now() / 1000);
  }

  private mac(body: string): string {
    return b64(crypto.createHmac("sha256", this.key).update(body).digest().subarray(0, 24));
  }

  issue(action: string, params: Record<string, unknown>): [string, number] {
    const expires = Math.trunc(this.clock()) + this.ttl;
    const payload = { a: action, n: crypto.randomBytes(8).toString("hex"), e: expires, h: paramsDigest(params) };
    const body = b64(Buffer.from(pyJsonDumps(payload, { separators: [",", ":"] })));
    return [`${body}.${this.mac(body)}`, expires];
  }

  /** Verify and burn `token`. Returns the token nonce (usable as an idempotency seed). */
  consume(token: string, action: string, params: Record<string, unknown>): string {
    const t = token.trim();
    const dot = t.indexOf(".");
    if (dot < 0) throw new ConfirmationError("Malformed confirmation token");
    const body = t.slice(0, dot);
    const mac = t.slice(dot + 1);
    if (!timingSafeEqualStr(mac, this.mac(body))) {
      throw new ConfirmationError("Invalid confirmation token (not issued by this server process)");
    }
    let payload: { a: unknown; n: unknown; e: unknown; h: unknown };
    try {
      payload = JSON.parse(unb64(body).toString("utf-8"));
    } catch {
      throw new ConfirmationError("Malformed confirmation token");
    }
    const nonce = pyStr(payload.n);
    const now = this.clock();
    for (const [n, exp] of Array.from(this.used.entries())) {
      if (exp < now) this.used.delete(n);
    }
    if (this.used.has(nonce)) {
      throw new ConfirmationError("Confirmation token already used; run the prepare step again");
    }
    // Burn the token on any authentic attempt, even if it then fails a check below.
    this.used.set(nonce, Number(payload.e) + 1);
    if (payload.a !== action) throw new ConfirmationError("Confirmation token was issued for a different action");
    if (now > Number(payload.e)) throw new ConfirmationError("Confirmation token expired; run the prepare step again");
    if (!timingSafeEqualStr(pyStr(payload.h), paramsDigest(params))) {
      throw new ConfirmationError("Parameters differ from the ones that were prepared/confirmed");
    }
    return nonce;
  }
}
