/** Configuration, loaded exclusively from environment variables. */

import os from "node:os";
import path from "node:path";
import { Decimal, InvalidOperation } from "./decimal.js";
import { ConfigError } from "./errors.js";
import { parsePyFloatStr, parsePyIntStr, pyRepr } from "./py.js";
import { Policy, Scope, parseScopes } from "./policy.js";
import type { Caps } from "./limits.js";

export const PRODUCTION_BASE_URL = "https://api.wise.com";
export const SANDBOX_BASE_URL = "https://api.wise-sandbox.com";

const TRUE = new Set(["1", "true", "yes", "on"]);
const FALSE = new Set(["0", "false", "no", "off", ""]);

export type Env = Record<string, string | undefined>;

function envBool(env: Env, name: string, dflt = false): boolean {
  const raw = env[name];
  if (raw === undefined) return dflt;
  const value = raw.trim().toLowerCase();
  if (TRUE.has(value)) return true;
  if (FALSE.has(value)) return false;
  throw new ConfigError(`${name}: expected true/false, got ${pyRepr(raw)}`);
}

function idSet(env: Env, name: string): Set<number> | null {
  const raw = (env[name] ?? "").trim();
  if (!raw) return null;
  const out = new Set<number>();
  for (const part of raw.split(",")) {
    if (!part.trim()) continue;
    const n = parsePyIntStr(part.trim());
    if (n === null) throw new ConfigError(`${name}: expected a comma-separated list of integer ids`);
    out.add(n);
  }
  return out;
}

/**
 * Parse an amount cap.
 *
 * `"500"` applies to every currency. `"EUR=500,USD=550"` is per currency; currencies not
 * listed are then refused (fail closed) unless a `*=...` entry is present.
 */
export function parseCaps(raw: string | undefined | null, name: string): Caps | null {
  if (raw === undefined || raw === null || !raw.trim()) return null;
  const caps: Caps = new Map();
  try {
    if (!raw.includes("=") && !raw.includes(":")) {
      caps.set("*", Decimal.parse(raw.trim()));
    } else {
      for (const part of raw.split(",")) {
        if (!part.trim()) continue;
        const replaced = part.replaceAll(":", "=");
        const idx = replaced.indexOf("=");
        const cur = idx >= 0 ? replaced.slice(0, idx) : replaced;
        const amount = idx >= 0 ? replaced.slice(idx + 1) : "";
        const key = cur.trim().toUpperCase();
        if (key !== "*" && (key.length !== 3 || !/^\p{L}+$/u.test(key))) {
          throw new ConfigError(`${name}: invalid currency code ${pyRepr(cur)}`);
        }
        caps.set(key, Decimal.parse(amount.trim()));
      }
    }
  } catch (e) {
    if (e instanceof InvalidOperation) throw new ConfigError(`${name}: invalid amount in ${pyRepr(raw)}`);
    throw e;
  }
  if ([...caps.values()].some((v) => !v.isFinite())) {
    throw new ConfigError(`${name}: amounts must be finite numbers (no Infinity/NaN)`);
  }
  if ([...caps.values()].some((v) => v.lt(Decimal.zero()))) throw new ConfigError(`${name}: amounts must be >= 0`);
  return caps;
}

/** Same location as the Python implementation, so both share audit log and spend state. */
export function defaultDataDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  let base: string;
  if (platform === "win32") base = env["LOCALAPPDATA"] || path.join(os.homedir(), "AppData", "Local");
  else if (platform === "darwin") base = path.join(os.homedir(), "Library", "Application Support");
  else base = env["XDG_DATA_HOME"] || path.join(os.homedir(), ".local", "share");
  return path.join(base, "wise-mcp");
}

export class Settings {
  readonly token: string | null;
  readonly sandbox: boolean;
  readonly enable: ReadonlySet<Scope>;
  readonly deny: ReadonlySet<Scope>;
  readonly readOnly: boolean;
  readonly allowedProfileIds: ReadonlySet<number> | null;
  readonly allowedRecipientIds: ReadonlySet<number> | null;
  readonly maxAmountPerTx: Caps | null;
  readonly maxAmountPerDay: Caps | null;
  readonly dataDir: string;
  readonly auditLogPath: string | null;
  readonly scaPrivateKeyPath: string | null;
  readonly timeoutSeconds: number;
  readonly confirmationTtlSeconds: number;

  constructor(init: Partial<Settings> = {}) {
    this.token = init.token ?? null;
    this.sandbox = init.sandbox ?? false;
    this.enable = init.enable ?? new Set();
    this.deny = init.deny ?? new Set();
    this.readOnly = init.readOnly ?? false;
    this.allowedProfileIds = init.allowedProfileIds ?? null;
    this.allowedRecipientIds = init.allowedRecipientIds ?? null;
    this.maxAmountPerTx = init.maxAmountPerTx ?? null;
    this.maxAmountPerDay = init.maxAmountPerDay ?? null;
    this.dataDir = init.dataDir ?? defaultDataDir();
    this.auditLogPath = init.auditLogPath ?? null;
    this.scaPrivateKeyPath = init.scaPrivateKeyPath ?? null;
    this.timeoutSeconds = init.timeoutSeconds ?? 30.0;
    this.confirmationTtlSeconds = init.confirmationTtlSeconds ?? 300;
    // The token must never show up in logs or inspection output.
    Object.defineProperty(this, "token", { enumerable: false });
  }

  get baseUrl(): string {
    return this.sandbox ? SANDBOX_BASE_URL : PRODUCTION_BASE_URL;
  }

  get auditPath(): string {
    return this.auditLogPath || path.join(this.dataDir, "audit.jsonl");
  }

  get spendStatePath(): string {
    return path.join(this.dataDir, "daily-spend.json");
  }

  policy(): Policy {
    return new Policy(this.enable, this.deny, {
      readOnly: this.readOnly,
      allowedProfileIds: this.allowedProfileIds,
    });
  }

  toJSON(): Record<string, unknown> {
    return { token: this.token ? "***" : null, sandbox: this.sandbox };
  }

  static fromEnv(env: Env = process.env): Settings {
    let enable: Set<Scope>;
    let deny: Set<Scope>;
    try {
      enable = parseScopes(env["WISE_ENABLE"], { envName: "WISE_ENABLE" });
      deny = parseScopes(env["WISE_DENY"], { envName: "WISE_DENY", allowWildcards: true });
    } catch (exc) {
      throw new ConfigError((exc as Error).message);
    }
    const token = (env["WISE_API_TOKEN"] || "").trim() || null;
    const timeout = parsePyFloatStr(env["WISE_TIMEOUT_SECONDS"] ?? "30");
    const ttl = parsePyIntStr(env["WISE_CONFIRMATION_TTL_SECONDS"] ?? "300");
    if (timeout === null || ttl === null) {
      throw new ConfigError("WISE_TIMEOUT_SECONDS / WISE_CONFIRMATION_TTL_SECONDS must be numbers");
    }
    if (!(timeout >= 1 && timeout <= 120)) throw new ConfigError("WISE_TIMEOUT_SECONDS must be between 1 and 120");
    if (!(ttl >= 30 && ttl <= 900)) throw new ConfigError("WISE_CONFIRMATION_TTL_SECONDS must be between 30 and 900");
    const dataDir = env["WISE_DATA_DIR"] ? env["WISE_DATA_DIR"] : defaultDataDir(env);
    const audit = env["WISE_AUDIT_LOG"] ? env["WISE_AUDIT_LOG"] : null;
    const key = env["WISE_SCA_PRIVATE_KEY_PATH"] ? env["WISE_SCA_PRIVATE_KEY_PATH"] : null;
    return new Settings({
      token,
      sandbox: envBool(env, "WISE_SANDBOX"),
      enable,
      deny,
      readOnly: envBool(env, "WISE_READ_ONLY"),
      allowedProfileIds: idSet(env, "WISE_ALLOWED_PROFILE_IDS"),
      allowedRecipientIds: idSet(env, "WISE_ALLOWED_RECIPIENT_IDS"),
      maxAmountPerTx: parseCaps(env["WISE_MAX_AMOUNT_PER_TX"], "WISE_MAX_AMOUNT_PER_TX"),
      maxAmountPerDay: parseCaps(env["WISE_MAX_AMOUNT_PER_DAY"], "WISE_MAX_AMOUNT_PER_DAY"),
      dataDir,
      auditLogPath: audit,
      scaPrivateKeyPath: key,
      timeoutSeconds: timeout,
      confirmationTtlSeconds: ttl,
    });
  }
}
