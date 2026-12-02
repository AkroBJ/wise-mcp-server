// Port of tests/test_policy.py
import { describe, expect, it } from "vitest";
import { PolicyError } from "./errors.js";
import { ALL_SCOPES, MONEY_MOVING_SCOPES, Policy, ROUTES, Scope, WRITE_SCOPES, parseScopes } from "./policy.js";

const setEq = (a: Iterable<unknown>, b: Iterable<unknown>) => expect(new Set(a)).toEqual(new Set(b));

describe("policy", () => {
  it("parse_scopes and errors", () => {
    setEq(parseScopes("invoices, Webhooks", { envName: "X" }), [Scope.INVOICES, Scope.WEBHOOKS]);
    setEq(parseScopes("", { envName: "X" }), []);
    expect(() => parseScopes("invoice", { envName: "WISE_ENABLE" })).toThrow(/unknown scope/);
    expect(() => parseScopes("*", { envName: "WISE_ENABLE" })).toThrow(/wildcards/);
    setEq(parseScopes("*", { envName: "WISE_DENY", allowWildcards: true }), WRITE_SCOPES);
  });

  it("read is the only default scope", () => {
    setEq(new Policy().effective, [Scope.READ]);
  });

  it("deny always wins over enable", () => {
    const p = new Policy([Scope.TRANSFERS, Scope.INVOICES], [Scope.TRANSFERS]);
    expect(p.isEnabled(Scope.TRANSFERS)).toBe(false);
    expect(p.isEnabled(Scope.INVOICES)).toBe(true);
  });

  it("denying transfers also denies batches", () => {
    const p = new Policy([Scope.BATCH_TRANSFERS], [Scope.TRANSFERS]);
    expect(p.denied.has(Scope.BATCH_TRANSFERS)).toBe(true);
    expect(p.isEnabled(Scope.BATCH_TRANSFERS)).toBe(false);
  });

  it("read-only forces every write scope off", () => {
    const p = new Policy([...WRITE_SCOPES], [], { readOnly: true });
    setEq(p.effective, [Scope.READ]);
    for (const s of WRITE_SCOPES) expect(p.denied.has(s)).toBe(true);
  });

  it("route table invariants", () => {
    for (const r of ROUTES) {
      if (r.method === "GET") expect(r.scope).toBe(Scope.READ);
      else expect(r.scope).not.toBe(Scope.READ);
    }
    setEq(new Set(ROUTES.map((r) => r.scope)), ALL_SCOPES);
    for (const s of MONEY_MOVING_SCOPES) expect(WRITE_SCOPES.has(s)).toBe(true);
  });

  for (const route of ROUTES.filter((r) => r.method !== "GET")) {
    it(`write route ${route.method} ${route.template} is blocked when its scope is denied`, () => {
      const path = route.template.replace("{p}", "123").replace("{id}", "456").replace("{uuid}", "abc-def").replace("{cur}", "EUR");
      const everything = new Policy([...WRITE_SCOPES]);
      expect(everything.authorize(route.method, path)).toBeTruthy();
      expect(() => new Policy([...WRITE_SCOPES], [route.scope]).authorize(route.method, path)).toThrow(/hard-denied/);
      expect(() => new Policy().authorize(route.method, path)).toThrow(/not enabled/);
      expect(() => new Policy([...WRITE_SCOPES], [], { readOnly: true }).authorize(route.method, path)).toThrow(/hard-denied/);
    });
  }

  for (const [method, path] of [
    ["POST", "/v1/quotes"],
    ["POST", "/v1/transfers/1/cancel"],
    ["DELETE", "/v1/transfers/1"],
    ["PUT", "/v4/profiles/1/balances/2"],
    ["POST", "/v3/spend/profiles/1/cards"],
    ["GET", "/v3/spend/profiles/1/cards"],
    ["GET", "/v1/profiles/1/../2/balances"],
    ["GET", "/v1/transfers?x=1"],
    ["GET", "/v1/transfers/%31"],
    ["GET", "//evil.example/v1/me"],
  ]) {
    it(`refuses unknown or unsafe request ${method} ${path}`, () => {
      expect(() => new Policy([...WRITE_SCOPES]).authorize(method, path)).toThrow(PolicyError);
    });
  }

  it("profile allowlist on path and query", () => {
    const p = new Policy([], [], { allowedProfileIds: [1] });
    p.authorize("GET", "/v4/profiles/1/balances");
    expect(() => p.authorize("GET", "/v4/profiles/2/balances")).toThrow(/WISE_ALLOWED_PROFILE_IDS/);
    expect(() => p.authorize("GET", "/v1/transfers", { profile: 2 })).toThrow(/WISE_ALLOWED_PROFILE_IDS/);
    expect(() => p.authorize("GET", "/v2/accounts", { profileId: "2" })).toThrow(/WISE_ALLOWED_PROFILE_IDS/);
  });

  it("describe lists states", () => {
    const d = new Policy([Scope.INVOICES], [Scope.TRANSFERS]).describe();
    const states = Object.fromEntries((d["scopes"] as { scope: string; state: string }[]).map((s) => [s.scope, s.state]));
    expect(states["read"]).toBe("enabled");
    expect(states["invoices"]).toBe("enabled");
    expect(states["transfers"]).toBe("DENIED");
    expect(states["batch_transfers"]).toBe("DENIED");
    expect(states["transfer_funding"]).toBe("DENIED");
    expect(states["webhooks"]).toBe("off");
  });
});
