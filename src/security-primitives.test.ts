// Port of tests/test_security_primitives.py
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Settings, parseCaps } from "./config.js";
import { ConfirmationManager } from "./confirm.js";
import { Decimal } from "./decimal.js";
import { ConfigError, ConfirmationError, LimitError } from "./errors.js";
import { SpendLimiter } from "./limits.js";
import { Scope } from "./policy.js";
import { redactText, sanitize } from "./redact.js";
import { tmpDir } from "./testing/helpers.js";

const D = (s: string) => Decimal.parse(s);
const capsObj = (c: Map<string, Decimal> | null) => (c === null ? null : Object.fromEntries([...c].map(([k, v]) => [k, v.toString()])));

describe("security primitives", () => {
  it("confirmation happy path and single use", () => {
    const m = new ConfirmationManager(300);
    const [token] = m.issue("execute_x", { a: 1, b: "2" });
    m.consume(token, "execute_x", { b: "2", a: 1 });
    expect(() => m.consume(token, "execute_x", { a: 1, b: "2" })).toThrow(/already used/);
  });

  it("confirmation rejects param change and burns token", () => {
    const m = new ConfirmationManager(300);
    const [token] = m.issue("execute_x", { amount: "10" });
    expect(() => m.consume(token, "execute_x", { amount: "11" })).toThrow(/differ/);
    expect(() => m.consume(token, "execute_x", { amount: "10" })).toThrow(/already used/);
  });

  it("confirmation expiry, action and forgery", () => {
    let t = 1_000_000.0;
    const m = new ConfirmationManager(300, { clock: () => t });
    let [token] = m.issue("execute_x", {});
    t += 301;
    expect(() => m.consume(token, "execute_x", {})).toThrow(/expired/);
    [token] = m.issue("execute_x", {});
    expect(() => m.consume(token, "execute_y", {})).toThrow(/different action/);
    const [forged] = new ConfirmationManager(300).issue("execute_x", {});
    expect(() => m.consume(forged, "execute_x", {})).toThrow(/Invalid/);
    expect(() => m.consume("garbage", "execute_x", {})).toThrow(/Malformed/);
    expect(() => m.consume("garbage", "execute_x", {})).toThrow(ConfirmationError);
  });

  it("caps parsing", () => {
    expect(capsObj(parseCaps("500", "X"))).toEqual({ "*": "500" });
    expect(capsObj(parseCaps("eur=500, USD:600", "X"))).toEqual({ EUR: "500", USD: "600" });
    expect(parseCaps(null, "X")).toBeNull();
    expect(() => parseCaps("EURO=5", "X")).toThrow(ConfigError);
    expect(() => parseCaps("abc", "X")).toThrow(ConfigError);
  });

  it("limiter per tx, per day and fail closed", () => {
    const state = path.join(tmpDir(), "s.json");
    const lim = new SpendLimiter(new Map([["EUR", D("100")]]), new Map([["EUR", D("150")]]), state);
    lim.check("EUR", D("100"));
    expect(() => lim.check("EUR", D("100.01"))).toThrow(/PER_TX/);
    expect(() => lim.check("USD", D("1"))).toThrow(/fail closed/);
    lim.record("EUR", D("100"));
    expect(() => lim.check("EUR", D("60"))).toThrow(/PER_DAY/);
    lim.check("EUR", D("50"));
    expect(new SpendLimiter(null, new Map([["*", D("150")]]), state).spentToday("EUR").toString()).toBe("100");
    expect(() => lim.check("EUR", D("60"))).toThrow(LimitError);
  });

  it("settings validation", () => {
    expect(() => Settings.fromEnv({ WISE_ENABLE: "transfer" })).toThrow(/unknown scope/);
    expect(() => Settings.fromEnv({ WISE_ENABLE: "all" })).toThrow(/wildcards/);
    expect(() => Settings.fromEnv({ WISE_READ_ONLY: "maybe" })).toThrow(ConfigError);
    expect(() => Settings.fromEnv({ WISE_ALLOWED_PROFILE_IDS: "1,abc" })).toThrow(ConfigError);
    const s = Settings.fromEnv({ WISE_API_TOKEN: "tok", WISE_DENY: "*", WISE_DATA_DIR: tmpDir() });
    expect(new Set(s.policy().effective)).toEqual(new Set([Scope.READ]));
    expect(JSON.stringify(s)).not.toContain('"tok"');
    expect(Object.keys(s)).not.toContain("token");
  });

  it("redaction", () => {
    expect(redactText("acct 1234567890")).not.toContain("1234567890");
    expect(redactText("acct 1234567890").endsWith("7890")).toBe(true);
    expect(redactText("iban DE89370400440532013000")).not.toContain("DE89370400440532013000");
    expect(redactText("my secret-tok here", ["secret-tok"])).toBe("my *** here");
    const out = sanitize({ details: { accountNumber: "12345678", sortCode: "040004", name: "Bob" } }) as {
      details: Record<string, string>;
    };
    expect(out.details["accountNumber"]).toBe("****5678");
    expect(out.details["name"]).toBe("Bob");
  });

  it("settings never expose the token through inspection", () => {
    const dir = tmpDir();
    const s = Settings.fromEnv({ WISE_API_TOKEN: "very-secret", WISE_DATA_DIR: dir });
    expect(JSON.stringify(s)).not.toContain("very-secret");
    expect(fs.existsSync(dir)).toBe(true);
  });
});
