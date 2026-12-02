/**
 * Python compatibility helpers.
 *
 * This server is a behaviour-for-behaviour port of the Python implementation (wise-mcp 0.2.0).
 * Python and JavaScript disagree on a few things that are visible to an MCP client or end up in
 * requests and the audit log:
 *
 * - Python keeps `10.0` (float) and `10` (int) apart; JSON.parse does not. `PyFloat` marks a
 *   number that Python would hold as a float, so it prints as `10.0`, like Python does.
 * - `repr()` / `str()` formatting (quotes, `None`, `True`, float notation) used in messages.
 * - `json.dumps` (separators, `ensure_ascii`, `sort_keys`) and pydantic's `to_json(indent=2)`.
 * - Python truthiness (`x or y`) and code-point (not UTF-16) string slicing.
 */

/** A number that Python holds as `float`. Serialises as a JSON number. */
export class PyFloat {
  constructor(public readonly value: number) {}
  toJSON(): number {
    return this.value;
  }
  valueOf(): number {
    return this.value;
  }
  toString(): string {
    return floatRepr(this.value);
  }
}

export type PyValue = unknown;

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof PyFloat);
}

/** Numeric value of an int or float (PyFloat), or undefined. */
export function numValue(v: unknown): number | undefined {
  if (v instanceof PyFloat) return v.value;
  if (typeof v === "number") return v;
  return undefined;
}

export function isPyInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
}

/** Python `repr(float)` ("short" repr style). */
export function floatRepr(n: number): string {
  if (Number.isNaN(n)) return "nan";
  if (n === Infinity) return "inf";
  if (n === -Infinity) return "-inf";
  if (n === 0) return Object.is(n, -0) ? "-0.0" : "0.0";
  const exp = n.toExponential(); // shortest round-trip digits, e.g. "1.2345e+3"
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(exp);
  if (!m) return String(n);
  const sign = m[1];
  const digits = m[2] + (m[3] ?? "");
  const e = parseInt(m[4], 10);
  if (e < -4 || e >= 16) {
    const mant = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const es = e < 0 ? `-${String(-e).padStart(2, "0")}` : `+${String(e).padStart(2, "0")}`;
    return `${sign}${mant}e${es}`;
  }
  // fixed notation
  const point = e + 1; // position of the decimal point in `digits`
  let s: string;
  if (point <= 0) s = `0.${"0".repeat(-point)}${digits}`;
  else if (point >= digits.length) s = `${digits}${"0".repeat(point - digits.length)}.0`;
  else s = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return sign + s;
}

const PY_REPR_ESCAPES: Record<string, string> = { "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t" };

/** Python `repr(str)`. */
export function strRepr(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = quote;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (PY_REPR_ESCAPES[ch]) out += PY_REPR_ESCAPES[ch];
    else if (ch === quote) out += `\\${quote}`;
    else if (cp < 0x20 || cp === 0x7f) out += `\\x${cp.toString(16).padStart(2, "0")}`;
    else if (cp >= 0x80 && cp < 0xa0) out += `\\x${cp.toString(16).padStart(2, "0")}`;
    else out += ch;
  }
  return out + quote;
}

/** Python `repr()` of a JSON-like value. */
export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (v instanceof PyFloat) return floatRepr(v.value);
  if (typeof v === "number") return Number.isInteger(v) && Math.abs(v) < 1e21 ? v.toFixed(0) : floatRepr(v);
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "string") return strRepr(v);
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(", ")}]`;
  if (isPlainObject(v)) {
    return `{${Object.entries(v)
      .map(([k, x]) => `${strRepr(k)}: ${pyRepr(x)}`)
      .join(", ")}}`;
  }
  return String(v);
}

/** Python `str()`: like repr, except a str is itself. */
export function pyStr(v: unknown): string {
  if (typeof v === "string") return v;
  if (v !== null && typeof v === "object" && "toPyStr" in v && typeof (v as { toPyStr: unknown }).toPyStr === "function") {
    return (v as { toPyStr(): string }).toPyStr();
  }
  return pyRepr(v);
}

/** Python name of the type of a JSON-like value (as pydantic shows it). */
export function pyTypeName(v: unknown): string {
  if (v === null || v === undefined) return "NoneType";
  if (typeof v === "boolean") return "bool";
  if (v instanceof PyFloat) return "float";
  if (typeof v === "number") return Number.isInteger(v) ? "int" : "float";
  if (typeof v === "string") return "str";
  if (Array.isArray(v)) return "list";
  return "dict";
}

/** Python truthiness. */
export function pyTruthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (v instanceof PyFloat) return v.value !== 0;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (isPlainObject(v)) return Object.keys(v).length > 0;
  return true;
}

/** Python `a or b` (returns the first truthy operand, else the last). */
export function pyOr(...vals: unknown[]): unknown {
  for (const v of vals) if (pyTruthy(v)) return v;
  return vals[vals.length - 1];
}

/** Python `s[:n]` on code points. */
export function pySlice(s: string, end: number): string {
  const chars = Array.from(s);
  return chars.length <= end ? s : chars.slice(0, end).join("");
}

export function pyLen(s: string): number {
  return Array.from(s).length;
}

function jsonString(s: string, ensureAscii: boolean): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ch = s[i];
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    else if (c < 0x20 || (ensureAscii && c > 0x7e)) out += `\\u${c.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return out + '"';
}

export interface DumpOptions {
  indent?: number;
  sortKeys?: boolean;
  separators?: [string, string];
  ensureAscii?: boolean;
  /** "repr" (Python json module, default) or "ryu" (pydantic-core / serde_json). */
  floatStyle?: "repr" | "ryu";
}

/** Python `json.dumps` for JSON-like values (PyFloat aware). */
export function pyJsonDumps(v: unknown, opts: DumpOptions = {}): string {
  const indent = opts.indent;
  const ensureAscii = opts.ensureAscii ?? true;
  const [itemSep, keySep] = opts.separators ?? (indent !== undefined ? [",", ": "] : [", ", ": "]);
  const fmtFloat = opts.floatStyle === "ryu" ? floatRyu : floatJson;
  const enc = (x: unknown, level: number): string => {
    if (x === null || x === undefined) return "null";
    if (x === true) return "true";
    if (x === false) return "false";
    if (x instanceof PyFloat) return fmtFloat(x.value);
    if (typeof x === "number") return Number.isInteger(x) && Math.abs(x) < 1e21 ? x.toFixed(0) : fmtFloat(x);
    if (typeof x === "bigint") return x.toString();
    if (typeof x === "string") return jsonString(x, ensureAscii);
    const nl = indent !== undefined ? "\n" + " ".repeat(indent * (level + 1)) : "";
    const close = indent !== undefined ? "\n" + " ".repeat(indent * level) : "";
    if (Array.isArray(x)) {
      if (x.length === 0) return "[]";
      return `[${nl}${x.map((i) => enc(i, level + 1)).join(itemSep + nl)}${close}]`;
    }
    if (isPlainObject(x)) {
      let entries = Object.entries(x).filter(([, val]) => val !== undefined);
      if (opts.sortKeys) entries = entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      if (entries.length === 0) return "{}";
      return `{${nl}${entries
        .map(([k, val]) => `${jsonString(k, ensureAscii)}${keySep}${enc(val, level + 1)}`)
        .join(itemSep + nl)}${close}}`;
    }
    return jsonString(String(x), ensureAscii);
  };
  return enc(v, 0);
}

function floatJson(n: number): string {
  if (Number.isNaN(n)) return "NaN";
  if (n === Infinity) return "Infinity";
  if (n === -Infinity) return "-Infinity";
  return floatRepr(n);
}

/**
 * Float formatting of pydantic-core's JSON serializer (serde_json / ryu "pretty" output):
 * `0.00001`, `4.2e-8`, `1e16`, `1000000000000000.0`. Python's json module uses repr instead.
 */
export function floatRyu(n: number): string {
  if (!Number.isFinite(n)) return "null";
  if (n === 0) return Object.is(n, -0) ? "-0.0" : "0.0";
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(n.toExponential());
  if (!m) return String(n);
  const sign = m[1];
  const digits = m[2] + (m[3] ?? "");
  const length = digits.length;
  const kk = parseInt(m[4], 10) + 1; // 10^(kk-1) <= |n| < 10^kk
  const k = kk - length;
  if (k >= 0 && kk <= 16) return `${sign}${digits}${"0".repeat(k)}.0`;
  if (kk > 0 && kk <= 16) return `${sign}${digits.slice(0, kk)}.${digits.slice(kk)}`;
  if (kk > -5 && kk <= 0) return `${sign}0.${"0".repeat(-kk)}${digits}`;
  const exp = kk - 1;
  const e = exp >= 0 ? `+${exp}` : String(exp);
  if (length === 1) return `${sign}${digits}e${e}`;
  return `${sign}${digits[0]}.${digits.slice(1)}e${e}`;
}

/** pydantic_core.to_json(value, indent=2): what the Python SDK puts in a tool's text content. */
export function pydanticToJsonIndent2(v: unknown): string {
  return pyJsonDumps(v, { indent: 2, ensureAscii: false, floatStyle: "ryu" });
}

/**
 * JSON parser that keeps Python's int/float distinction: number literals with a fraction or an
 * exponent become `PyFloat` (Python's json module returns float for those, int otherwise).
 *
 * A small recursive-descent parser with the strictness of JSON.parse. JSON.parse's source-text
 * access (reviver `context.source`) would do the same but needs Node >= 21; this runs on every
 * supported Node version with identical results.
 */
export function parseJsonPy(text: string): unknown {
  let i = 0;
  const n = text.length;
  const fail = (): never => {
    throw new SyntaxError(`Unexpected token in JSON at position ${i}`);
  };
  const ws = () => {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) i++;
      else break;
    }
  };
  const NUM = /-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/y;
  const parseString = (): string => {
    i++; // opening quote
    let out = "";
    let start = i;
    for (;;) {
      if (i >= n) fail();
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        out += text.slice(start, i);
        i++;
        return out;
      }
      if (c < 0x20) fail();
      if (c === 0x5c) {
        out += text.slice(start, i);
        const e = text[i + 1];
        const simple: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
        if (e !== undefined && e in simple) {
          out += simple[e];
          i += 2;
        } else if (e === "u") {
          const hex = text.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail();
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
        } else fail();
        start = i;
        continue;
      }
      i++;
    }
  };
  const value = (depth: number): unknown => {
    if (depth > 10000) fail();
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const obj: Record<string, unknown> = {};
      ws();
      if (text[i] === "}") {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail();
        const key = parseString();
        ws();
        if (text[i] !== ":") fail();
        i++;
        const v = value(depth + 1);
        if (key === "__proto__") Object.defineProperty(obj, key, { value: v, enumerable: true, writable: true, configurable: true });
        else obj[key] = v;
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return obj;
        }
        fail();
      }
    }
    if (c === "[") {
      i++;
      const arr: unknown[] = [];
      ws();
      if (text[i] === "]") {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(value(depth + 1));
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return arr;
        }
        fail();
      }
    }
    if (c === '"') return parseString();
    if (text.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (text.startsWith("false", i)) {
      i += 5;
      return false;
    }
    if (text.startsWith("null", i)) {
      i += 4;
      return null;
    }
    NUM.lastIndex = i;
    const m = NUM.exec(text);
    if (!m || m.index !== i) fail();
    i += m![0].length;
    const num = Number(m![0]);
    return m![1] !== undefined || m![2] !== undefined ? new PyFloat(num) : num;
  };
  const result = value(0);
  ws();
  if (i !== n) fail();
  return result;
}

/** Deep copy that keeps PyFloat instances. */
export function deepCopy<T>(v: T): T {
  if (Array.isArray(v)) return v.map(deepCopy) as unknown as T;
  if (v instanceof PyFloat) return v;
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = deepCopy(x);
    return out as T;
  }
  return v;
}

/** Python `int(str)` for base-10 strings (whitespace and underscores allowed). */
export function parsePyIntStr(s: string): number | null {
  const t = s.trim();
  if (!/^[+-]?\d+(_\d+)*$/.test(t)) return null;
  return Number(t.replace(/_/g, ""));
}

/** Python `float(str)`; returns null on ValueError. */
export function parsePyFloatStr(s: string): number | null {
  const t = s.trim().toLowerCase();
  if (/^[+-]?(inf|infinity)$/.test(t)) return t.startsWith("-") ? -Infinity : Infinity;
  if (/^[+-]?nan$/.test(t)) return NaN;
  if (!/^[+-]?((\d+(_\d+)*)(\.(\d+(_\d+)*)?)?|\.\d+(_\d+)*)(e[+-]?\d+(_\d+)*)?$/.test(t)) return null;
  return Number(t.replace(/_/g, ""));
}

/** libuv error message ("not a directory") -> C strerror style ("Not a directory"). */
export function strerror(err: unknown): string {
  const e = err as NodeJS.ErrnoException;
  const code = e?.code;
  const map: Record<string, string> = {
    ENOENT: "No such file or directory",
    ENOTDIR: "Not a directory",
    EACCES: "Permission denied",
    EPERM: "Operation not permitted",
    EISDIR: "Is a directory",
    EROFS: "Read-only file system",
    ENOSPC: "No space left on device",
    EEXIST: "File exists",
    EMFILE: "Too many open files",
    ENAMETOOLONG: "File name too long",
    ELOOP: "Too many levels of symbolic links",
  };
  if (code && map[code]) return map[code];
  return e?.message ?? String(err);
}
