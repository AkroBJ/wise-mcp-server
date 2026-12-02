/** Redaction helpers: keep secrets and full bank account numbers out of logs and audit files. */

import { isPlainObject, pyStr, pySlice } from "./py.js";

/** Keys whose values are always masked in audit records. */
export const SENSITIVE_KEYS: ReadonlySet<string> = new Set(
  [
    "accountNumber",
    "iban",
    "sortCode",
    "routingNumber",
    "abartn",
    "bsbCode",
    "ifscCode",
    "clabe",
    "cardNumber",
    "pan",
    "cvv",
    "cvc",
    "pin",
    "token",
    "apiToken",
    "authorization",
    "password",
    "secret",
    "x-signature",
    "x-2fa-approval",
    "confirmation_token",
  ].map((k) => k.toLowerCase()),
);

// Python `re` is Unicode-aware: \d is any decimal digit and \b uses Unicode word characters.
const LONG_DIGITS = /\p{Nd}{7,}/gu;
const IBAN_LIKE = /(?<![\p{L}\p{N}_])[A-Z]{2}\p{Nd}{2}[A-Z0-9]{8,30}(?![\p{L}\p{N}_])/gu;

export function mask(value: string, keep = 4): string {
  const chars = Array.from(value);
  if (chars.length <= keep) return "*".repeat(chars.length);
  return "*".repeat(chars.length - keep) + chars.slice(chars.length - keep).join("");
}

/** Remove secret values verbatim and mask anything that looks like an account number. */
export function redactText(text: string, secrets: Iterable<string | null | undefined> = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("***");
  }
  out = out.replace(IBAN_LIKE, (m) => mask(m));
  return out.replace(LONG_DIGITS, (m) => mask(m));
}

/** Return a deep copy of `obj` that is safe to persist in the audit log. */
export function sanitize(obj: unknown, secrets: Iterable<string | null | undefined> = [], depth = 0): unknown {
  const secretList = Array.from(secrets);
  if (depth > 8) return "<truncated>";
  if (isPlainObject(obj)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = v === null || v === "" ? v : mask(pyStr(v));
      } else {
        out[k] = sanitize(v, secretList, depth + 1);
      }
    }
    return out;
  }
  if (Array.isArray(obj)) return obj.slice(0, 50).map((v) => sanitize(v, secretList, depth + 1));
  if (typeof obj === "string") return redactText(pySlice(obj, 500), secretList);
  return obj;
}
