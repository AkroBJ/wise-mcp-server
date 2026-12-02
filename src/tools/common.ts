/** Shared tool plumbing: the App container, the scope-gated registrar and helpers. */

import { AuditLog } from "../audit.js";
import { FetchLike, Sleep, WiseClient } from "../client.js";
import { Settings } from "../config.js";
import { ConfirmationManager } from "../confirm.js";
import { PolicyError, ToolError, WiseMcpError } from "../errors.js";
import { SpendLimiter } from "../limits.js";
import { logger } from "../logger.js";
import { Policy, Scope } from "../policy.js";
import { PyFloat, isPlainObject, pyStr } from "../py.js";
import { TOOL_DEFINITIONS, ToolDefinition } from "./definitions.js";

export type Args = Record<string, unknown>;
export type ToolFn = (args: Args) => Promise<Record<string, unknown>>;

/** Serialises every money-moving execute step so cap check, Wise call and spend record are atomic. */
export class Mutex {
  private tail: Promise<void> = Promise.resolve();
  async run<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((res) => (release = res));
    const prev = this.tail;
    this.tail = prev.then(() => next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

export interface AppOptions {
  fetch?: FetchLike;
  sleep?: Sleep;
  /** Test hook (the equivalent of the Python `transport` argument). */
  baseUrl?: string;
}

export class App {
  readonly registeredTools = new Map<string, string>();
  readonly skippedTools = new Map<string, string>();
  /** Registered (wrapped) tool functions by name, for direct invocation in tests. */
  readonly toolFunctions = new Map<string, ToolFn>();
  readonly moneyLock = new Mutex();

  constructor(
    readonly settings: Settings,
    readonly policy: Policy,
    readonly audit: AuditLog,
    readonly client: WiseClient,
    readonly confirmations: ConfirmationManager,
    readonly limiter: SpendLimiter,
  ) {}

  static create(settings: Settings, opts: AppOptions = {}): App {
    const policy = settings.policy();
    const audit = new AuditLog(settings.auditPath, [settings.token]);
    return new App(
      settings,
      policy,
      audit,
      new WiseClient(settings, policy, audit, { fetch: opts.fetch, sleep: opts.sleep, baseUrl: opts.baseUrl }),
      new ConfirmationManager(settings.confirmationTtlSeconds),
      new SpendLimiter(settings.maxAmountPerTx, settings.maxAmountPerDay, settings.spendStatePath),
    );
  }

  checkRecipient(recipientId: unknown, tool: string): void {
    const allowed = this.settings.allowedRecipientIds;
    if (allowed === null || recipientId === null || recipientId === undefined) return;
    if (!allowed.has(pyInt(recipientId))) {
      this.audit.record("write_blocked", { tool, reason: "recipient not allowlisted", recipient_id: recipientId });
      throw new PolicyError(`Recipient ${pyStr(recipientId)} is not in WISE_ALLOWED_RECIPIENT_IDS`);
    }
  }

  private blocked(write: boolean, tool: string, reason: string): PolicyError {
    if (write) this.audit.record("write_blocked", { tool, reason });
    return new PolicyError(reason);
  }

  /**
   * Verify that a transfer fetched by id belongs to `profileId` and to the profile allowlist.
   *
   * Wise transfers carry the owning business profile in `business` (null for personal
   * profiles). Endpoints addressed only by transfer id have no profile in the path, so the
   * request-level policy cannot check them: this is done here, on the fetched object.
   */
  checkTransferProfile(transfer: unknown, opts: { tool: string; profileId?: number | null; write?: boolean }): void {
    const write = opts.write ?? false;
    if (!isPlainObject(transfer)) throw this.blocked(write, opts.tool, "Unexpected transfer payload from Wise; refusing");
    const tid = pyStr(transfer["id"] ?? null);
    const business = transfer["business"] ?? null;
    const profileId = opts.profileId ?? null;
    if (profileId !== null && business !== null && pyInt(business) !== pyInt(profileId)) {
      throw this.blocked(write, opts.tool, `Transfer ${tid} belongs to profile ${pyStr(business)}, not to profile ${profileId}`);
    }
    const allowed = this.policy.allowedProfileIds;
    if (allowed === null) return;
    if (business === null) {
      throw this.blocked(
        write,
        opts.tool,
        `Transfer ${tid} has no business profile; it cannot be verified against ` +
          "WISE_ALLOWED_PROFILE_IDS (fail closed)",
      );
    }
    if (!allowed.has(pyInt(business))) {
      throw this.blocked(
        write,
        opts.tool,
        `Transfer ${tid} belongs to profile ${pyStr(business)}, which is not in WISE_ALLOWED_PROFILE_IDS`,
      );
    }
  }

  /** Verify that a recipient account fetched by id belongs to an allowlisted profile. */
  checkRecipientProfile(account: unknown, opts: { tool: string; write?: boolean }): void {
    const allowed = this.policy.allowedProfileIds;
    if (allowed === null) return;
    let owner: unknown = null;
    let rid: unknown = null;
    if (isPlainObject(account)) {
      owner = "profileId" in account ? account["profileId"] : (account["profile"] ?? null);
      rid = account["id"] ?? null;
    }
    if (owner === null || owner === undefined || !allowed.has(pyInt(owner))) {
      throw this.blocked(
        opts.write ?? false,
        opts.tool,
        `Recipient ${pyStr(rid)} belongs to profile ${pyStr(owner ?? null)}, which is not in WISE_ALLOWED_PROFILE_IDS`,
      );
    }
  }
}

/** Python `int(x)`; raises like Python (TypeError/ValueError -> unexpected internal error). */
export function pyInt(v: unknown): number {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof PyFloat) {
    if (!Number.isFinite(v.value)) throw new TypeError("cannot convert float NaN/inf to integer");
    return Math.trunc(v.value);
  }
  if (typeof v === "number") return Math.trunc(v);
  if (typeof v === "string") {
    const t = v.trim();
    if (/^[+-]?\d+(_\d+)*$/.test(t)) return Number(t.replace(/_/g, ""));
    throw new TypeError(`invalid literal for int() with base 10: ${v}`);
  }
  throw new TypeError("int() argument must be a string, a bytes-like object or a real number");
}

/** `x.get(key)` on a value that Python code treats as a dict (crashes like Python otherwise). */
export function dget(obj: unknown, key: string): unknown {
  if (!isPlainObject(obj)) throw new TypeError(`'${obj === null ? "NoneType" : typeof obj}' object has no attribute 'get'`);
  return obj[key] ?? null;
}

/** `x[key]` on a dict (KeyError / TypeError like Python otherwise). */
export function ditem(obj: unknown, key: string): unknown {
  if (Array.isArray(obj)) throw new TypeError("list indices must be integers or slices, not str");
  if (!isPlainObject(obj)) throw new TypeError("object is not subscriptable");
  if (!(key in obj)) throw new TypeError(`KeyError: '${key}'`);
  return obj[key];
}

/** Python `len(data)` when data is a list, else None. */
export function items(data: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = { count: Array.isArray(data) ? data.length : null, items: data };
  Object.assign(out, extra);
  return out;
}

export interface ToolOptions {
  readOnly: boolean;
  destructive?: boolean;
  idempotent?: boolean;
  openWorld?: boolean;
}

export interface RegisteredTool {
  name: string;
  scope: Scope;
  definition: ToolDefinition;
  annotations: {
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
    readOnlyHint: boolean;
    title: string;
  };
  fn: ToolFn;
}

/** Convert our exceptions into tool errors with safe, explicit messages (Python `_safe`). */
function safe(name: string, fn: ToolFn): ToolFn {
  return async (args) => {
    try {
      return await fn(args);
    } catch (exc) {
      if (exc instanceof WiseMcpError) throw new ToolError(exc.message);
      if (exc instanceof ToolError) throw exc;
      logger.error(`Unexpected error in tool ${name}:`, exc instanceof Error ? (exc.stack ?? exc.message) : String(exc));
      throw new ToolError(`Unexpected internal error in ${name} (see server stderr)`);
    }
  };
}

/** Registers tools only if their scope is enabled by the policy. */
export class Registrar {
  readonly tools: RegisteredTool[] = [];

  constructor(
    readonly app: App,
    readonly enforceScopes = true,
  ) {}

  tool(scope: Scope, name: string, opts: ToolOptions, fn: ToolFn): void {
    const definition = TOOL_DEFINITIONS[name];
    if (!definition) throw new Error(`no definition for tool ${name}`);
    if (this.enforceScopes && !this.app.policy.isEnabled(scope)) {
      this.app.skippedTools.set(name, scope);
      return;
    }
    const wrapped = safe(name, fn);
    this.tools.push({
      name,
      scope,
      definition,
      // Key order as the Python server sends it on the wire.
      annotations: {
        destructiveHint: opts.readOnly ? false : (opts.destructive ?? false),
        idempotentHint: opts.readOnly ? true : (opts.idempotent ?? false),
        openWorldHint: opts.openWorld ?? false,
        readOnlyHint: opts.readOnly,
        title: definition.title,
      },
      fn: wrapped,
    });
    this.app.registeredTools.set(name, scope);
    this.app.toolFunctions.set(name, wrapped);
  }
}

/** Sorted object of a Map<string,string> (Python `dict(sorted(d.items()))`). */
export function sortedDict(m: ReadonlyMap<string, string>): Record<string, string> {
  return Object.fromEntries([...m.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
