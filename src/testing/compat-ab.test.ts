/**
 * Randomised A/B test of the Python compatibility layer, with CPython / the Python reference
 * implementation as the oracle (testing/oracle.py).
 *
 * Seeded generators produce thousands of inputs per function (floats, JSON values, strings with
 * digits and IBAN-like runs, decimals, ISO dates, caps, scope lists, environments and tool
 * arguments); every result must equal Python's, including which inputs raise.
 *
 * Requires WISE_AB_PYTHON (see ab.test.ts). Seed: WISE_AB_SEED (default 20261202).
 */

import { spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { describe, expect, it } from "vitest";
import { Settings, parseCaps } from "../config.js";
import { paramsDigest } from "../confirm.js";
import { Decimal, InvalidOperation } from "../decimal.js";
import { ConfigError } from "../errors.js";
import { IsoDateError, iso } from "../isodate.js";
import { parseScopes } from "../policy.js";
import { PyFloat, floatRepr, isPlainObject, parseJsonPy, pyJsonDumps, pyRepr, pydanticToJsonIndent2 } from "../py.js";
import { mask, redactText, sanitize } from "../redact.js";
import { TOOL_DEFINITIONS } from "../tools/definitions.js";
import { JsonSchema, tryValidateArguments } from "../validate.js";

const PY = process.env["WISE_AB_PYTHON"];
const SEED = Number(process.env["WISE_AB_SEED"] ?? 20261202);
const N = Number(process.env["WISE_AB_CASES"] ?? 1500);

// --- seeded PRNG -----------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);
const int = (n: number) => Math.floor(rnd() * n);
const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)];
// Pick whole code points (an emoji must not be split into lone surrogates).
const chars = (alphabet: string, len: number) => {
  const cps = Array.from(alphabet);
  return Array.from({ length: len }, () => cps[int(cps.length)]).join("");
};

function randFloat(): number {
  switch (int(8)) {
    case 0:
      return int(1e6) / pick([1, 10, 100, 1000]);
    case 1:
      return (rnd() - 0.5) * 10 ** (int(40) - 20);
    case 2:
      return int(2 ** 31) * 1.0;
    case 3:
      return pick([0.1, 0.2, 0.3, 1e16, 1e15, 9.999999999999999e15, 1e-4, 1e-5, 123456789.123, 5e-324, 1.7976931348623157e308, -0.0]);
    case 4:
      return Number((rnd() * 1000).toFixed(int(6)));
    default:
      return (rnd() - 0.5) * 10 ** int(25);
  }
}

const UNI = "aZ09 '\"\\\n\t-_.,:;€äöüßé漢字🙂\u0001\u007f\u0085";
function randString(maxLen = 12): string {
  return chars(UNI, int(maxLen));
}

function randJson(depth = 0): unknown {
  const k = int(depth > 2 ? 6 : 9);
  switch (k) {
    case 0:
      return null;
    case 1:
      return rnd() < 0.5;
    case 2:
      return int(2000) - 1000;
    case 3:
      return new PyFloat(randFloat());
    case 4:
    case 5:
      return randString();
    case 6:
      return Array.from({ length: int(4) }, () => randJson(depth + 1));
    default: {
      const o: Record<string, unknown> = {};
      for (let i = 0; i < int(4); i++) o[pick(["iban", "IBAN", "accountNumber", "name", "token", "x-signature", randString(6)])] = randJson(depth + 1);
      return o;
    }
  }
}

function randTextWithNumbers(): string {
  const parts = [
    () => chars("0123456789", 1 + int(12)),
    () => "DE" + chars("0123456789", 2) + chars("0123456789ABCDEFGHIJ", 8 + int(24)),
    () => pick(["CH93 0076 2011 6238 5295 7", "acct ", " ", "-", "_", "x", "é", "٣٤٥٦٧٨٩٠", "tok-SECRET"]),
    () => randString(5),
  ];
  return Array.from({ length: 1 + int(6) }, () => pick(parts)()).join("");
}

function randDecimalStr(): string {
  return pick([
    () => String(int(100000)),
    () => `${int(1000)}.${chars("0123456789", int(4))}`,
    () => `${pick(["", "-", "+"])}${int(99)}${pick(["e", "E"])}${pick(["", "-", "+"])}${int(30)}`,
    () => pick(["Infinity", "-inf", "nan", "sNaN", "NaN12", "1_000", "_1", "1__0", "", " 7 ", ".5", "1.", "abc", "1e", "0.00", "-0", "1E+3", "Inf1"]),
    () => chars("0123456789._-+eE ", 1 + int(6)),
  ])();
}

function randIso(): string {
  // Years < 1000 are left out: Python's strftime("%Y") pads them differently per platform.
  const y = pick(["2026", "2024", "1000", "9999", "2025", "1970"]);
  const mo = pick(["01", "02", "12", "13", "00", "06"]);
  const d = pick(["01", "28", "29", "30", "31", "32", "15"]);
  let s = `${y}-${mo}-${d}`;
  if (rnd() < 0.7) {
    s += `T${pick(["00", "12", "23", "24"])}:${pick(["00", "30", "59", "60"])}`;
    if (rnd() < 0.7) s += `:${pick(["00", "59", "60"])}`;
    if (rnd() < 0.4) s += `.${chars("0123456789", 1 + int(6))}`;
    if (rnd() < 0.6) s += pick(["Z", "+01:00", "-0130", "+23:59", "+24:00", "-05:00", "+0000"]);
  }
  return s;
}

// --- oracle ----------------------------------------------------------------------------------
class Oracle {
  private proc = spawn(PY!, [path.join(import.meta.dirname, "oracle.py")], { stdio: ["pipe", "pipe", "inherit"] });
  private lines = readline.createInterface({ input: this.proc.stdout });
  private queue: ((v: { ok?: unknown; err?: string }) => void)[] = [];
  constructor() {
    this.lines.on("line", (l) => this.queue.shift()?.(JSON.parse(l)));
  }
  ask(fn: string, args: unknown[]): Promise<{ ok?: unknown; err?: string }> {
    return new Promise((res) => {
      this.queue.push(res);
      this.proc.stdin.write(JSON.stringify({ fn, args }) + "\n");
    });
  }
  close(): void {
    this.proc.stdin.end();
  }
}

type Outcome = { ok?: unknown; err?: string };
function ours(f: () => unknown, errName: (e: unknown) => string): Outcome {
  try {
    return { ok: f() };
  } catch (e) {
    return { err: errName(e) };
  }
}

async function compare(oracle: Oracle, fn: string, cases: unknown[][], local: (...a: unknown[]) => Outcome): Promise<string[]> {
  const answers = await Promise.all(cases.map((c) => oracle.ask(fn, c)));
  const bad: string[] = [];
  answers.forEach((py, i) => {
    const ts = local(...cases[i]);
    const a = JSON.stringify(py);
    const b = JSON.stringify(ts);
    if (a !== b) bad.push(`${fn}(${JSON.stringify(cases[i])})\n  python ${a}\n  ts     ${b}`);
  });
  return bad;
}

const decErr = (e: unknown) => (e instanceof InvalidOperation ? "InvalidOperation" : `JS:${String(e)}`);

describe.skipIf(!PY)("compat A/B: Python compatibility layer vs CPython (randomised)", () => {
  it(`agrees with CPython on ${N} cases per function (seed ${SEED})`, async () => {
    const oracle = new Oracle();
    const bad: string[] = [];
    try {
      const floats = Array.from({ length: N }, () => [String(randFloat())]);
      bad.push(...(await compare(oracle, "float_repr", floats, (s) => ({ ok: floatRepr(Number(s)) }))));

      const jsons = Array.from({ length: N }, () => [pyJsonDumps(randJson(), { ensureAscii: false })]);
      bad.push(...(await compare(oracle, "py_repr", jsons, (s) => ({ ok: pyRepr(parseJsonPy(s as string)) }))));
      bad.push(...(await compare(oracle, "to_json", jsons, (s) => ({ ok: pydanticToJsonIndent2(parseJsonPy(s as string)) }))));
      bad.push(
        ...(await compare(oracle, "dumps_compact", jsons, (s) => ({
          ok: pyJsonDumps(parseJsonPy(s as string), { ensureAscii: false, separators: [",", ":"] }),
        }))),
      );
      const objs = Array.from({ length: N }, () => {
        const o: Record<string, unknown> = {};
        for (let i = 0; i < 1 + int(5); i++) o[randString(6)] = pick([int(1e6), randString(8), [int(9), int(9)], null, true]);
        return [pyJsonDumps(o, { ensureAscii: false })];
      });
      bad.push(...(await compare(oracle, "digest", objs, (s) => ({ ok: paramsDigest(parseJsonPy(s as string) as Record<string, unknown>) }))));

      const texts = Array.from({ length: N }, () => [randTextWithNumbers(), rnd() < 0.3 ? ["tok-SECRET", ""] : []]);
      bad.push(...(await compare(oracle, "redact", texts, (t, s) => ({ ok: redactText(t as string, s as string[]) }))));
      bad.push(...(await compare(oracle, "mask", texts.map((t) => [t[0]]), (t) => ({ ok: mask(t as string) }))));
      const sanitizeCases = Array.from({ length: N }, () => [pyJsonDumps(randJson(), { ensureAscii: false }), ["tok-SECRET"]]);
      bad.push(
        ...(await compare(oracle, "sanitize", sanitizeCases, (j, s) => ({
          ok: pyJsonDumps(sanitize(parseJsonPy(j as string), s as string[]), { ensureAscii: false, separators: [",", ":"] }),
        }))),
      );

      const decs = Array.from({ length: N }, () => [randDecimalStr()]);
      bad.push(
        ...(await compare(oracle, "decimal", decs, (s) =>
          ours(() => {
            const d = Decimal.parse(s as string);
            return [d.toString(), d.isFinite()];
          }, decErr),
        )),
      );
      const finite = () => pick([String(int(10000)), `${int(500)}.${chars("0123456789", 1 + int(3))}`, `${int(9)}E${pick(["+", "-"])}${int(8)}`]);
      const pairs = Array.from({ length: N }, () => [finite(), rnd() < 0.2 ? "-" + finite() : finite()]);
      bad.push(...(await compare(oracle, "decimal_add", pairs, (a, b) => ours(() => Decimal.parse(a as string).add(Decimal.parse(b as string)).toString(), decErr))));
      bad.push(...(await compare(oracle, "decimal_cmp", pairs, (a, b) => ours(() => Decimal.parse(a as string).cmp(Decimal.parse(b as string)), decErr))));

      const isos = Array.from({ length: N }, () => [randIso(), rnd() < 0.5]);
      bad.push(
        ...(await compare(oracle, "iso", isos, (v, end) =>
          ours(
            () => iso(v as string, { end: end as boolean }),
            (e) => (e instanceof IsoDateError ? (e.message === "date value out of range" ? "OverflowError" : "ValueError") : `JS:${String(e)}`),
          ),
        )),
      );

      const capsCases = Array.from({ length: N }, () => [
        pick([
          () => randDecimalStr(),
          () => `${pick(["EUR", "usd", "CHF", "EURO", "*", "€€€", "ab"])}${pick(["=", ":"])}${randDecimalStr()}`,
          () => `EUR=${int(500)}, ${pick(["USD", "chf", "X"])}:${randDecimalStr()}`,
          () => pick(["", " ", ",", "EUR=", "=5", "EUR=1,EUR=2", "1e3", "eur:1e3, usd=2_000.50"]),
        ])(),
      ]);
      bad.push(
        ...(await compare(oracle, "caps", capsCases, (raw) =>
          ours(
            () => {
              const c = parseCaps(raw as string, "X");
              return c === null ? null : Object.fromEntries([...c].map(([k, v]) => [k, v.toString()]));
            },
            (e) => (e instanceof ConfigError ? `ConfigError: ${e.message}` : `JS:${String(e)}`),
          ),
        )),
      );

      const scopeWords = ["read", "invoices", "Webhooks", "QUOTES", "transfers", "transfer_funding", "*", "all", "writes", "bogus", "", " ", "batch_transfers;balance_moves"];
      const scopeCases = Array.from({ length: N }, () => [
        Array.from({ length: int(4) }, () => pick(scopeWords)).join(pick([",", ", ", ";"])),
        rnd() < 0.5,
      ]);
      bad.push(
        ...(await compare(oracle, "scopes", scopeCases, (raw, wild) =>
          ours(
            () => [...parseScopes(raw as string, { envName: "E", allowWildcards: wild as boolean })].map(String).sort(),
            (e) => `ValueError: ${(e as Error).message}`,
          ),
        )),
      );

      const envCases = Array.from({ length: N }, () => {
        const env: Record<string, string> = { WISE_DATA_DIR: "/tmp/x" };
        const opts: [string, () => string][] = [
          ["WISE_API_TOKEN", () => pick(["", " ", "tok", " tok "])],
          ["WISE_SANDBOX", () => pick(["true", "1", "on", "YES", "no", "", "maybe", " off "])],
          ["WISE_READ_ONLY", () => pick(["true", "false", "0", "2"])],
          ["WISE_ENABLE", () => pick(["", "invoices", "transfers,quotes", "all", "bogus"])],
          ["WISE_DENY", () => pick(["", "*", "transfers", "writes,read", "nope"])],
          ["WISE_ALLOWED_PROFILE_IDS", () => pick(["", "1", "1, 2,", " 3 ,4", "1,abc", "+5", "1_0", "1.5"])],
          ["WISE_ALLOWED_RECIPIENT_IDS", () => pick(["", "5", "5,6", "x"])],
          ["WISE_MAX_AMOUNT_PER_TX", () => pick(["", "500", "EUR=1", "EUR=x", "inf"])],
          ["WISE_MAX_AMOUNT_PER_DAY", () => pick(["", "*=10", "CHF:1e2"])],
          ["WISE_TIMEOUT_SECONDS", () => pick(["30", "1", "120", "0.5", "121", "abc", " 5 ", "1e1", "inf", "nan", "1_0"])],
          ["WISE_CONFIRMATION_TTL_SECONDS", () => pick(["300", "30", "900", "29", "901", "3e2", " 60 ", "60.0"])],
        ];
        for (const [k, f] of opts) if (rnd() < 0.4) env[k] = f();
        return [env];
      });
      bad.push(
        ...(await compare(oracle, "settings", envCases, (env) =>
          ours(
            () => {
              const s = Settings.fromEnv(env as Record<string, string>);
              const caps = (c: Settings["maxAmountPerTx"]) => (c && c.size ? Object.fromEntries([...c].map(([k, v]) => [k, v.toString()])) : null);
              return {
                sandbox: s.sandbox,
                read_only: s.readOnly,
                enable: [...s.enable].map(String).sort(),
                deny: [...s.deny].map(String).sort(),
                profiles: s.allowedProfileIds ? [...s.allowedProfileIds].sort((a, b) => a - b) : null,
                recipients: s.allowedRecipientIds ? [...s.allowedRecipientIds].sort((a, b) => a - b) : null,
                tx: caps(s.maxAmountPerTx),
                day: caps(s.maxAmountPerDay),
                timeout: floatRepr(s.timeoutSeconds),
                ttl: s.confirmationTtlSeconds,
                token: Boolean(s.token),
              };
            },
            (e) => (e instanceof ConfigError ? `ConfigError: ${e.message}` : `JS:${String(e)}`),
          ),
        )),
      );

      // Random tool arguments: values drawn from each parameter's schema neighbourhood.
      const toolNames = Object.keys(TOOL_DEFINITIONS);
      const valuePool: unknown[] = [
        1, 0, -1, 7, new PyFloat(1.0), new PyFloat(2.5), "1", "EUR", "eur", "", "q-1", "2026-01-01", "2026-01-01T10:00:00Z",
        true, false, null, [], ["STANDARD"], ["X"], {}, { iban: "x" }, "[1]", '{"name":"x"}', "a".repeat(120), "https://x.ch/h",
        [{ name: "A", unit_price: 1 }], { name: "P" }, "COMPLETED", "BALANCE", "x".repeat(20),
      ];
      const argCases = Array.from({ length: N }, () => {
        const name = pick(toolNames);
        const props = Object.keys((TOOL_DEFINITIONS[name].inputSchema["properties"] as Record<string, unknown>) ?? {});
        const args: Record<string, unknown> = {};
        for (const p of props) if (rnd() < 0.75) args[p] = pick(valuePool);
        if (rnd() < 0.1) args["extra_" + int(9)] = pick(valuePool);
        return [name, pyJsonDumps(args, { ensureAscii: false })];
      });
      const conv = (x: unknown): unknown => {
        if (x instanceof PyFloat) return { __float__: floatRepr(x.value) };
        if (Array.isArray(x)) return x.map(conv);
        if (isPlainObject(x)) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, conv(v)]));
        return x;
      };
      bad.push(
        ...(await compare(oracle, "validate", argCases, (name, json) => {
          const r = tryValidateArguments(TOOL_DEFINITIONS[name as string].inputSchema as JsonSchema, parseJsonPy(json as string) as Record<string, unknown>);
          return { ok: "text" in r ? { error: r.text } : { value: conv(r.value) } };
        })),
      );
    } finally {
      oracle.close();
    }
    const fs = await import("node:fs");
    const dir = path.join(import.meta.dirname, "ab-artifacts");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "compat-disagreements.txt"), bad.join("\n") + "\n");
    expect(bad.slice(0, 12).join("\n"), `${bad.length} disagreements`).toBe("");
  }, 600000);
});
