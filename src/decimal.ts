/**
 * Minimal exact decimal type with Python `decimal.Decimal` semantics for what this server needs:
 * parsing (same grammar as `Decimal(str)`), finiteness, comparison, addition and `str()`.
 *
 * Amounts flow through the caps, the confirmation binding and user-visible summaries as
 * `str(Decimal)`, e.g. "120.5", "40.0", "1E+3". Using floats here would change those strings.
 */

export class InvalidOperation extends Error {}

type Special = "inf" | "nan" | "snan" | null;

export class Decimal {
  private constructor(
    readonly negative: boolean,
    /** coefficient digits (no sign), "0" for zero */
    readonly coeff: bigint,
    readonly exp: number,
    readonly special: Special,
  ) {}

  static parse(raw: string): Decimal {
    const t = raw.trim();
    // CPython's Decimal() drops every "_" before parsing ("1_000.5", even "1__0").
    const s = t.replace(/_/g, "");
    const m = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(s);
    if (m) {
      const neg = m[1] === "-";
      const intPart = m[2] ?? "";
      const frac = m[3] ?? m[4] ?? "";
      const e = (m[5] ? parseInt(m[5], 10) : 0) - frac.length;
      return new Decimal(neg, BigInt((intPart + frac).replace(/^0+(?=\d)/, "") || "0"), e, null);
    }
    const sp = /^([+-])?(inf|infinity|nan|snan)(\d*)$/i.exec(s);
    if (sp) {
      const neg = sp[1] === "-";
      const kind = sp[2].toLowerCase();
      if ((kind === "inf" || kind === "infinity") && sp[3]) throw new InvalidOperation(raw);
      // NaN keeps its diagnostic payload ("NaN12"), without leading zeros.
      const payload = sp[3] ? BigInt(sp[3]) : 0n;
      return new Decimal(neg, payload, 0, kind.startsWith("inf") ? "inf" : (kind as Special));
    }
    throw new InvalidOperation(raw);
  }

  /** Python `Decimal(str(value))` for an int or float coming from JSON / tool arguments. */
  static fromPy(value: unknown): Decimal {
    return Decimal.parse(pyNumberStr(value));
  }

  isFinite(): boolean {
    return this.special === null;
  }

  isNaN(): boolean {
    return this.special === "nan" || this.special === "snan";
  }

  private signedCoeffAt(exp: number): bigint {
    const scaled = this.coeff * 10n ** BigInt(this.exp - exp);
    return this.negative ? -scaled : scaled;
  }

  /** -1, 0, 1. Raises InvalidOperation for NaN operands (like Python's < and >). */
  cmp(other: Decimal): number {
    if (this.isNaN() || other.isNaN()) throw new InvalidOperation("comparison with NaN");
    const inf = (d: Decimal): number => (d.special === "inf" ? (d.negative ? -1 : 1) : 0);
    if (inf(this) !== 0 || inf(other) !== 0) {
      const a = inf(this);
      const b = inf(other);
      if (a === b) return 0;
      if (a !== 0 && b !== 0) return a < b ? -1 : 1;
      return a !== 0 ? a : -b;
    }
    const e = Math.min(this.exp, other.exp);
    const x = this.signedCoeffAt(e);
    const y = other.signedCoeffAt(e);
    return x < y ? -1 : x > y ? 1 : 0;
  }

  lt(o: Decimal): boolean {
    return this.cmp(o) < 0;
  }
  le(o: Decimal): boolean {
    return this.cmp(o) <= 0;
  }
  gt(o: Decimal): boolean {
    return this.cmp(o) > 0;
  }

  add(o: Decimal): Decimal {
    if (!this.isFinite() || !o.isFinite()) throw new InvalidOperation("non-finite addition");
    const e = Math.min(this.exp, o.exp);
    const sum = this.signedCoeffAt(e) + o.signedCoeffAt(e);
    const neg = sum < 0n || (sum === 0n && this.negative && o.negative);
    return new Decimal(neg, sum < 0n ? -sum : sum, e, null);
  }

  static zero(): Decimal {
    return new Decimal(false, 0n, 0, null);
  }

  /** Python `str(Decimal)` (to-scientific-string). */
  toString(): string {
    const sign = this.negative ? "-" : "";
    if (this.special === "inf") return `${sign}Infinity`;
    const payload = this.coeff > 0n ? this.coeff.toString() : "";
    if (this.special === "nan") return `${sign}NaN${payload}`;
    if (this.special === "snan") return `${sign}sNaN${payload}`;
    const c = this.coeff.toString();
    const e = this.exp;
    const adjusted = e + c.length - 1;
    if (e <= 0 && adjusted >= -6) {
      if (e === 0) return sign + c;
      const pos = c.length + e;
      if (pos > 0) return `${sign}${c.slice(0, pos)}.${c.slice(pos)}`;
      return `${sign}0.${"0".repeat(-pos)}${c}`;
    }
    const mant = c.length > 1 ? `${c[0]}.${c.slice(1)}` : c;
    return `${sign}${mant}E${adjusted >= 0 ? "+" : ""}${adjusted}`;
  }

  toPyStr(): string {
    return this.toString();
  }

  toJSON(): string {
    return this.toString();
  }
}

import { PyFloat, floatRepr } from "./py.js";

/** Python `str(value)` for a JSON number (int or float) or any other value. */
export function pyNumberStr(value: unknown): string {
  if (value instanceof PyFloat) return floatRepr(value.value);
  if (typeof value === "number") return Number.isInteger(value) ? value.toFixed(0) : floatRepr(value);
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  return String(value);
}
