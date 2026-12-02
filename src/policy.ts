/**
 * Permission model: capability scopes and the request-level allowlist.
 *
 * Every HTTP call made by this server goes through `Policy.authorize` *before* any byte
 * leaves the process. The rules, in order:
 *
 * 1. The path must be syntactically safe (no traversal, no encoded characters, no query string).
 * 2. The (method, path) pair must match an entry in `ROUTES`. Anything else is refused.
 * 3. If the route's scope is in the deny set, the call is refused. Deny always wins.
 * 4. If the route's scope is not in the effective (enabled) set, the call is refused.
 * 5. If a profile allowlist is configured, the profile id in the path or query must be on it.
 */

import { PolicyError } from "./errors.js";
import { parsePyIntStr, pyRepr, PyFloat } from "./py.js";

export enum Scope {
  READ = "read",
  INVOICES = "invoices",
  WEBHOOKS = "webhooks",
  RECIPIENTS = "recipients",
  QUOTES = "quotes",
  TRANSFERS = "transfers",
  TRANSFER_FUNDING = "transfer_funding",
  BATCH_TRANSFERS = "batch_transfers",
  BALANCE_MOVES = "balance_moves",
}

/** All scopes in declaration order (Python enum iteration order). */
export const ALL_SCOPES: readonly Scope[] = [
  Scope.READ,
  Scope.INVOICES,
  Scope.WEBHOOKS,
  Scope.RECIPIENTS,
  Scope.QUOTES,
  Scope.TRANSFERS,
  Scope.TRANSFER_FUNDING,
  Scope.BATCH_TRANSFERS,
  Scope.BALANCE_MOVES,
];

export const WRITE_SCOPES: ReadonlySet<Scope> = new Set(ALL_SCOPES.filter((s) => s !== Scope.READ));

/** Scopes whose tools can move money out of (or between) balances. */
export const MONEY_MOVING_SCOPES: ReadonlySet<Scope> = new Set([
  Scope.TRANSFER_FUNDING,
  Scope.BATCH_TRANSFERS,
  Scope.BALANCE_MOVES,
]);

/** Denying a scope also denies the scopes listed here (batch transfers and funding *are* transfers). */
export const IMPLIED_DENIES: ReadonlyMap<Scope, ReadonlySet<Scope>> = new Map([
  [Scope.TRANSFERS, new Set([Scope.BATCH_TRANSFERS, Scope.TRANSFER_FUNDING])],
]);

export const SCOPE_DESCRIPTIONS: Readonly<Record<Scope, string>> = {
  [Scope.READ]:
    "Read-only GET access: profiles, balances, account details, activities, statements, " +
    "transfers, recipients, rates, invoices, webhooks.",
  [Scope.INVOICES]: "Create, fill and publish invoices (acquiring payment requests). Receives money only.",
  [Scope.WEBHOOKS]: "Create and delete profile webhook subscriptions.",
  [Scope.RECIPIENTS]: "Create and deactivate recipient (payee) accounts.",
  [Scope.QUOTES]: "Create and update transfer quotes.",
  [Scope.TRANSFERS]:
    "Create, validate and cancel UNFUNDED transfer drafts. Moves no money: the draft is " +
    "paid in the Wise app or with transfer_funding. Denying it also denies transfer_funding and batch_transfers.",
  [Scope.TRANSFER_FUNDING]: "FUND (pay) existing transfers from your balance (moves money out).",
  [Scope.BATCH_TRANSFERS]: "Create, complete, cancel and FUND batch transfer groups (moves money out).",
  [Scope.BALANCE_MOVES]:
    "Open/close balances and jars, convert between currencies, move money between " + "your own balances.",
};

const ID = String.raw`\d{1,20}`;
const UUID = String.raw`[A-Za-z0-9-]{1,64}`;
const CUR = String.raw`[A-Z]{3}`;
const P = String.raw`(?<profile>${ID})`;

export interface Route {
  method: string;
  template: string;
  scope: Scope;
  pattern: RegExp;
}

function regexEscapeLiteral(s: string): string {
  // Python's templates are used as regex verbatim; only "." occurs (statement.json) and it
  // matches any character there, exactly as in Python. Keep it unescaped for parity.
  return s;
}

function r(method: string, template: string, scope: Scope): Route {
  const regex = regexEscapeLiteral(template)
    .replaceAll("{p}", P)
    .replaceAll("{id}", ID)
    .replaceAll("{uuid}", UUID)
    .replaceAll("{cur}", CUR);
  return { method, template, scope, pattern: new RegExp(`^(?:${regex})$`) };
}

const R = Scope.READ;
const INV = Scope.INVOICES;
const W = Scope.WEBHOOKS;
const RC = Scope.RECIPIENTS;
const Q = Scope.QUOTES;
const T = Scope.TRANSFERS;
const TF = Scope.TRANSFER_FUNDING;
const B = Scope.BATCH_TRANSFERS;
const BM = Scope.BALANCE_MOVES;

/** The complete allowlist. Any (method, path) not listed here can never be called. */
export const ROUTES: readonly Route[] = [
  // --- read -------------------------------------------------------------------------------
  r("GET", "/v2/profiles", R),
  r("GET", "/v2/profiles/{p}", R),
  r("GET", "/v1/me", R),
  r("GET", "/v4/profiles/{p}/balances", R),
  r("GET", "/v4/profiles/{p}/balances/{id}", R),
  r("GET", "/v1/profiles/{p}/total-funds/{cur}", R),
  r("GET", "/v1/profiles/{p}/balance-capacity", R),
  r("GET", "/v1/profiles/{p}/account-details", R),
  r("GET", "/v3/profiles/{p}/account-details-orders", R),
  r("GET", "/v4/profiles/{p}/multi-currency-account", R),
  r("GET", "/v2/borderless-accounts-configuration/profiles/{p}/available-currencies", R),
  r("GET", "/v2/borderless-accounts-configuration/profiles/{p}/payin-currencies", R),
  r("GET", "/v1/profiles/{p}/activities", R),
  r("GET", "/v1/profiles/{p}/balance-statements/{id}/statement.json", R),
  r("GET", "/v1/transfers", R),
  r("GET", "/v1/transfers/{id}", R),
  r("GET", "/v1/transfers/{id}/payments", R),
  r("GET", "/v1/delivery-estimates/{id}", R),
  r("GET", "/v2/accounts", R),
  r("GET", "/v2/accounts/{id}", R),
  r("GET", "/v1/account-requirements", R),
  r("GET", "/v1/rates", R),
  r("GET", "/v1/currencies", R),
  r("GET", "/v4/comparisons", R),
  r("GET", "/v3/profiles/{p}/quotes/{uuid}", R),
  r("GET", "/v2/profiles/{p}/acquiring/payment-requests", R),
  r("GET", "/v2/profiles/{p}/acquiring/payment-requests/{uuid}", R),
  r("GET", "/v1/profiles/{p}/acquiring/requesting-configuration/currency-options", R),
  r("GET", "/v3/profiles/{p}/subscriptions", R),
  r("GET", "/v3/profiles/{p}/subscriptions/{uuid}", R),
  r("GET", "/v3/profiles/{p}/batch-groups/{uuid}", R),
  // --- invoices ---------------------------------------------------------------------------
  r("POST", "/v2/profiles/{p}/acquiring/payment-requests", INV),
  r("PUT", "/v2/profiles/{p}/acquiring/payment-requests/{uuid}", INV),
  r("PUT", "/v2/profiles/{p}/acquiring/payment-requests/{uuid}/status", INV),
  // --- webhooks ---------------------------------------------------------------------------
  r("POST", "/v3/profiles/{p}/subscriptions", W),
  r("DELETE", "/v3/profiles/{p}/subscriptions/{uuid}", W),
  // --- recipients -------------------------------------------------------------------------
  r("POST", "/v1/accounts", RC),
  r("DELETE", "/v2/accounts/{id}", RC),
  // --- quotes -----------------------------------------------------------------------------
  r("POST", "/v3/profiles/{p}/quotes", Q),
  r("PATCH", "/v3/profiles/{p}/quotes/{uuid}", Q),
  // --- transfers --------------------------------------------------------------------------
  r("POST", "/v1/transfer-requirements", T),
  r("POST", "/v1/transfers", T),
  r("PUT", "/v1/transfers/{id}/cancel", T),
  // --- transfer funding (moves money) -------------------------------------------------------
  r("POST", "/v3/profiles/{p}/transfers/{id}/payments", TF),
  // --- batch transfers --------------------------------------------------------------------
  r("POST", "/v3/profiles/{p}/batch-groups", B),
  r("POST", "/v3/profiles/{p}/batch-groups/{uuid}/transfers", B),
  r("PATCH", "/v3/profiles/{p}/batch-groups/{uuid}", B),
  r("POST", "/v3/profiles/{p}/batch-payments/{uuid}/payments", B),
  // --- balance moves ----------------------------------------------------------------------
  r("POST", "/v4/profiles/{p}/balances", BM),
  r("DELETE", "/v4/profiles/{p}/balances/{id}", BM),
  r("POST", "/v2/profiles/{p}/balance-movements", BM),
];

const SAFE_PATH = /^\/[A-Za-z0-9/_.-]*$/;
const PROFILE_QUERY_KEYS = ["profile", "profileId"] as const;

/**
 * Parse a comma-separated scope list. Unknown names are a hard configuration error.
 *
 * Wildcards (`*`, `all`, `writes`) are only accepted where `allowWildcards` is set,
 * i.e. for WISE_DENY. Enabling must always be explicit, scope by scope.
 */
export function parseScopes(
  raw: string | undefined | null,
  opts: { envName: string; allowWildcards?: boolean },
): Set<Scope> {
  const out = new Set<Scope>();
  if (!raw) return out;
  const valid = new Set<string>(ALL_SCOPES);
  for (const item of raw.replaceAll(";", ",").split(",")) {
    const name = item.trim().toLowerCase();
    if (!name) continue;
    if (name === "*" || name === "all" || name === "writes") {
      if (!opts.allowWildcards) {
        throw new Error(`${opts.envName}: wildcards are not allowed here; list scopes explicitly`);
      }
      for (const s of WRITE_SCOPES) out.add(s);
      continue;
    }
    if (!valid.has(name)) {
      throw new Error(
        `${opts.envName}: unknown scope ${pyRepr(name)}. Valid scopes: ${[...valid].sort().join(", ")}`,
      );
    }
    out.add(name as Scope);
  }
  return out;
}

function sortedValues(set: Iterable<Scope>): string[] {
  return [...set].map((s) => s as string).sort();
}

/** Python `int(x)` for a profile id given as int, float or str. */
function pyIntProfile(v: unknown): number {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof PyFloat) {
    if (!Number.isFinite(v.value)) throw new TypeError("cannot convert float");
    return Math.trunc(v.value);
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new TypeError("cannot convert float");
    return Math.trunc(v);
  }
  if (typeof v === "string") {
    const n = parsePyIntStr(v);
    if (n === null) throw new TypeError("invalid literal");
    return n;
  }
  throw new TypeError("int() argument must be a string or a number");
}

export class Policy {
  readonly requested: ReadonlySet<Scope>;
  readonly denied: ReadonlySet<Scope>;
  readonly readOnly: boolean;
  readonly effective: ReadonlySet<Scope>;
  readonly allowedProfileIds: ReadonlySet<number> | null;

  constructor(
    enable: Iterable<Scope> = [],
    deny: Iterable<Scope> = [],
    opts: { readOnly?: boolean; allowedProfileIds?: Iterable<number> | null } = {},
  ) {
    const denied = new Set<Scope>(deny);
    for (const scope of [...denied]) {
      for (const s of IMPLIED_DENIES.get(scope) ?? []) denied.add(s);
    }
    const readOnly = opts.readOnly ?? false;
    if (readOnly) for (const s of WRITE_SCOPES) denied.add(s);
    const requested = new Set<Scope>([Scope.READ, ...enable]);
    this.requested = requested;
    this.denied = denied;
    this.readOnly = readOnly;
    this.effective = new Set([...requested].filter((s) => !denied.has(s)));
    this.allowedProfileIds =
      opts.allowedProfileIds !== undefined && opts.allowedProfileIds !== null ? new Set(opts.allowedProfileIds) : null;
  }

  isEnabled(scope: Scope): boolean {
    return this.effective.has(scope) && !this.denied.has(scope);
  }

  checkProfile(profileId: unknown): void {
    if (this.allowedProfileIds === null || profileId === null || profileId === undefined) return;
    let pid: number;
    try {
      pid = pyIntProfile(profileId);
    } catch {
      throw new PolicyError(`Invalid profile id ${pyRepr(profileId)}`);
    }
    if (!this.allowedProfileIds.has(pid)) {
      throw new PolicyError(`Profile ${pid} is not in WISE_ALLOWED_PROFILE_IDS`);
    }
  }

  match(method: string, path: string): Route | null {
    const m = method.toUpperCase();
    for (const route of ROUTES) {
      if (route.method === m && route.pattern.test(path)) return route;
    }
    return null;
  }

  /** Return the matching route or throw PolicyError. Never touches the network. */
  authorize(method: string, path: string, params?: Record<string, unknown> | null): Route {
    const m = method.toUpperCase();
    if (!SAFE_PATH.test(path) || path.includes("..") || path.includes("//")) {
      throw new PolicyError(`Refused unsafe path ${pyRepr(path)}`);
    }
    const route = this.match(m, path);
    if (route === null) throw new PolicyError(`${m} ${path} is not on the allowlist`);
    // Deny list first: it is absolute.
    if (this.denied.has(route.scope)) {
      throw new PolicyError(
        `${m} ${route.template} belongs to scope '${route.scope}', which is hard-denied ` + "(WISE_DENY / WISE_READ_ONLY)",
      );
    }
    if (!this.effective.has(route.scope)) {
      throw new PolicyError(
        `${m} ${route.template} belongs to scope '${route.scope}', which is not enabled (add it to WISE_ENABLE)`,
      );
    }
    const match = route.pattern.exec(path);
    if (match?.groups && "profile" in match.groups) this.checkProfile(match.groups["profile"]);
    for (const key of PROFILE_QUERY_KEYS) {
      if (params && params[key] !== null && params[key] !== undefined) this.checkProfile(params[key]);
    }
    return route;
  }

  describe(): Record<string, unknown> {
    const scopes = ALL_SCOPES.map((scope) => {
      let state: string;
      if (this.denied.has(scope)) state = "DENIED";
      else if (this.effective.has(scope)) state = "enabled";
      else state = "off";
      return {
        scope: scope as string,
        state,
        money_moving: MONEY_MOVING_SCOPES.has(scope),
        description: SCOPE_DESCRIPTIONS[scope],
        endpoints: ROUTES.filter((rt) => rt.scope === scope).map((rt) => `${rt.method} ${rt.template}`),
      };
    });
    return {
      read_only_mode: this.readOnly,
      effective_scopes: sortedValues(this.effective),
      denied_scopes: sortedValues(this.denied),
      allowed_profile_ids: this.allowedProfileIds !== null ? [...this.allowedProfileIds].sort((a, b) => a - b) : null,
      scopes,
    };
  }
}
