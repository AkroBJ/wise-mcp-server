/**
 * The single HTTP client used by every tool.
 *
 * Security properties:
 *
 * - Base URL is fixed (production or sandbox). Callers only pass a *path*; absolute URLs are refused.
 * - Every call is authorised by `Policy` before any network I/O.
 * - Every non-GET attempt is written to the audit log first (fail closed if the log is unwritable),
 *   then its outcome is recorded. Blocked attempts are audited too.
 * - Only GET requests are retried (429 / 5xx / transport errors, exponential backoff).
 * - The token is never included in errors, logs or audit records.
 * - Optional SCA: if Wise answers 403 with a one-time token, it is signed with the private key at
 *   `WISE_SCA_PRIVATE_KEY_PATH` and the request is retried once.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import { AuditLog } from "./audit.js";
import { Settings } from "./config.js";
import { ConfigError, PolicyError, ScaRequiredError, WiseApiError } from "./errors.js";
import { Policy, Route } from "./policy.js";
import { PyFloat, floatRepr, isPlainObject, parseJsonPy, parsePyFloatStr, pyJsonDumps, pyOr, pySlice, pyStr } from "./py.js";
import { redactText } from "./redact.js";
import { SERVER_VERSION } from "./version.js";

export const RETRY_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504]);
export const MAX_GET_ATTEMPTS = 3;
export const SCA_DOCS = "https://docs.wise.com/guides/developer/auth-and-security/sca-and-2fa";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
export type Sleep = (seconds: number) => Promise<void>;

/** Sign a Wise SCA one-time token with an RSA private key (SHA256withRSA, base64). */
export function signScaChallenge(oneTimeToken: string, keyPath: string): string {
  let key: crypto.KeyObject;
  try {
    key = crypto.createPrivateKey({ key: fs.readFileSync(keyPath), format: "pem" });
  } catch (exc) {
    // Same exception names the Python implementation reports (type(exc).__name__).
    const e = exc as NodeJS.ErrnoException;
    const osNames: Record<string, string> = {
      ENOENT: "FileNotFoundError",
      EACCES: "PermissionError",
      EPERM: "PermissionError",
      EISDIR: "IsADirectoryError",
      ENOTDIR: "NotADirectoryError",
    };
    let kind = "ValueError";
    if (e.code && osNames[e.code]) kind = osNames[e.code];
    else if (e.code && /^E[A-Z]+$/.test(e.code)) kind = "OSError";
    else if (/passphrase|encrypted/i.test(e.message ?? "")) kind = "TypeError";
    throw new ScaRequiredError(`Cannot load SCA private key: ${kind}`);
  }
  if (key.asymmetricKeyType !== "rsa") {
    throw new ScaRequiredError("WISE_SCA_PRIVATE_KEY_PATH must be an RSA private key (PEM)");
  }
  return crypto.sign("sha256", Buffer.from(oneTimeToken), { key, padding: crypto.constants.RSA_PKCS1_PADDING }).toString(
    "base64",
  );
}

/** httpx `primitive_value_to_str`. */
function queryValue(v: unknown): string {
  if (v === true) return "true";
  if (v === false) return "false";
  if (v === null || v === undefined) return "";
  if (v instanceof PyFloat) return floatRepr(v.value);
  return pyStr(v);
}

/** httpx exception class name for a failed fetch (shown in the network error message). */
function transportErrorName(err: unknown): string {
  const e = err as { name?: string; cause?: { code?: string; name?: string } };
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return "ReadTimeout";
  const code = e?.cause?.code ?? "";
  if (code === "UND_ERR_CONNECT_TIMEOUT") return "ConnectTimeout";
  if (code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT") return "ReadTimeout";
  if (["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "EAI_AGAIN", "ECONNRESET"].includes(code)) {
    return code === "ECONNRESET" ? "ReadError" : "ConnectError";
  }
  if (code === "UND_ERR_SOCKET") return "ReadError";
  return "TransportError";
}

export interface RequestOptions {
  params?: Record<string, unknown> | null;
  json?: unknown;
  headers?: Record<string, string> | null;
  tool?: string;
}

export class WiseClient {
  readonly settings: Settings;
  readonly policy: Policy;
  readonly audit: AuditLog;
  sleep: Sleep;
  private readonly fetchImpl: FetchLike;
  private readonly baseUrl: string;

  constructor(
    settings: Settings,
    policy: Policy,
    audit: AuditLog,
    opts: { fetch?: FetchLike; sleep?: Sleep; baseUrl?: string } = {},
  ) {
    this.settings = settings;
    this.policy = policy;
    this.audit = audit;
    this.fetchImpl = opts.fetch ?? ((url, init) => fetch(url, init));
    this.sleep = opts.sleep ?? ((s) => new Promise((res) => setTimeout(res, s * 1000)));
    // Only tests pass baseUrl (the equivalent of the Python transport hook): configuration
    // cannot point the client at another host.
    this.baseUrl = opts.baseUrl ?? settings.baseUrl;
  }

  async get(path: string, params?: Record<string, unknown> | null, opts: { tool?: string } = {}): Promise<unknown> {
    return this.request("GET", path, { params, tool: opts.tool });
  }

  async request(method: string, path: string, opts: RequestOptions = {}): Promise<unknown> {
    const m = method.toUpperCase();
    const tool = opts.tool ?? "";
    const isWrite = m !== "GET";
    const cleanParams: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(opts.params ?? {})) if (v !== null && v !== undefined) cleanParams[k] = v;
    const json = opts.json === undefined ? null : opts.json;
    if (path.includes("://") || !path.startsWith("/")) {
      if (isWrite) this.audit.record("write_blocked", { tool, method: m, path, reason: "absolute URL" });
      throw new PolicyError("Only relative API paths are allowed");
    }
    let route: Route;
    try {
      route = this.policy.authorize(m, path, cleanParams);
    } catch (exc) {
      if (isWrite && exc instanceof PolicyError) {
        this.audit.record("write_blocked", { tool, method: m, path, reason: exc.message });
      }
      throw exc;
    }
    if (!this.settings.token) throw new ConfigError("WISE_API_TOKEN is not set");
    if (isWrite) {
      // Fail closed: if this throws (unwritable log), nothing is sent.
      this.audit.record("write_attempt", { tool, method: m, path, scope: route.scope, body: json });
    }
    let result: unknown;
    try {
      result = await this.send(m, path, route, cleanParams, json, opts.headers ?? null);
    } catch (exc) {
      if (isWrite) {
        this.audit.record("write_failed", {
          tool,
          method: m,
          path,
          scope: route.scope,
          error: exc instanceof Error ? exc.message : String(exc),
        });
      }
      throw exc;
    }
    if (isWrite) {
      this.audit.record("write_ok", {
        tool,
        method: m,
        path,
        scope: route.scope,
        result_id: isPlainObject(result) ? (result["id"] ?? null) : null,
      });
    }
    return result;
  }

  private buildUrl(path: string, params: Record<string, unknown>): string {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (Array.isArray(v)) for (const item of v) qs.append(k, queryValue(item));
      else qs.append(k, queryValue(v));
    }
    const q = qs.toString();
    return `${this.baseUrl}${path}${q ? `?${q}` : ""}`;
  }

  private async send(
    method: string,
    path: string,
    route: Route,
    params: Record<string, unknown>,
    body: unknown,
    extraHeaders: Record<string, string> | null,
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": `wise-mcp-server/${SERVER_VERSION}`,
      Authorization: `Bearer ${this.settings.token}`,
    };
    let payload: string | undefined;
    if (body !== null && body !== undefined) {
      payload = pyJsonDumps(body, { ensureAscii: false, separators: [",", ":"] });
      headers["Content-Type"] = "application/json";
    }
    if (extraHeaders) Object.assign(headers, extraHeaders);
    const attempts = method === "GET" ? MAX_GET_ATTEMPTS : 1;
    let scaDone = false;
    let attempt = 0;
    const url = this.buildUrl(path, params);
    for (;;) {
      attempt += 1;
      let resp: Response;
      let text: string;
      try {
        resp = await this.fetchImpl(url, {
          method,
          headers,
          body: payload,
          redirect: "manual",
          signal: AbortSignal.timeout(this.settings.timeoutSeconds * 1000),
        });
        text = await resp.text();
      } catch (exc) {
        if (attempt < attempts) {
          await this.sleep(Math.min(0.5 * 2 ** (attempt - 1), 8));
          continue;
        }
        throw new WiseApiError(0, `Network error contacting Wise (${transportErrorName(exc)})`);
      }

      if (resp.status === 403 && !scaDone && WiseClient.isScaChallenge(resp)) {
        const ott = resp.headers.get("x-2fa-approval") ?? "";
        const keyPath = this.settings.scaPrivateKeyPath;
        if (keyPath === null) {
          throw new ScaRequiredError(
            `Wise requires Strong Customer Authentication for ${method} ${route.template}. ` +
              "Upload a public key in Wise (Settings > API tokens > Manage public keys) and set " +
              `WISE_SCA_PRIVATE_KEY_PATH to the matching RSA private key. See ${SCA_DOCS}`,
          );
        }
        headers["x-2fa-approval"] = ott;
        headers["X-Signature"] = signScaChallenge(ott, keyPath);
        scaDone = true;
        continue;
      }

      if (method === "GET" && RETRY_STATUSES.has(resp.status) && attempt < attempts) {
        await this.sleep(WiseClient.retryDelay(resp, attempt));
        continue;
      }
      return this.parse(resp, text, method, route);
    }
  }

  static isScaChallenge(resp: Response): boolean {
    const result = (resp.headers.get("x-2fa-approval-result") ?? "").toUpperCase();
    return result === "REJECTED" && Boolean(resp.headers.get("x-2fa-approval"));
  }

  static retryDelay(resp: Response, attempt: number): number {
    const retryAfter = resp.headers.get("retry-after");
    if (retryAfter) {
      const n = parsePyFloatStr(retryAfter);
      if (n !== null && !Number.isNaN(n)) return Math.min(n, 10.0);
    }
    return Math.min(0.5 * 2 ** (attempt - 1), 8.0);
  }

  private parse(resp: Response, text: string, method: string, route: Route): unknown {
    if (resp.status >= 400) {
      const [message, code] = this.errorMessage(resp, text);
      if (resp.status === 403 && resp.headers.get("x-2fa-approval-result")) {
        throw new ScaRequiredError(`Wise rejected the SCA signature for ${method} ${route.template}: ${message}`);
      }
      throw new WiseApiError(resp.status, message, { code, traceId: resp.headers.get("x-trace-id") });
    }
    if (!text) return {};
    try {
      return parseJsonPy(text);
    } catch {
      return { raw: redactText(pySlice(text, 2000), [this.settings.token]) };
    }
  }

  private errorMessage(resp: Response, text: string): [string, unknown] {
    let code: unknown = null;
    // httpx reports the reason phrase the server sent on the status line (HTTP/1.1), as fetch does.
    let message = resp.statusText || "error";
    let data: unknown = undefined;
    try {
      data = parseJsonPy(text);
    } catch {
      data = undefined;
    }
    if (isPlainObject(data)) {
      const errors = data["errors"];
      if (Array.isArray(errors) && errors.length > 0 && isPlainObject(errors[0])) {
        message = pyStr(pyOr(errors[0]["message"] ?? null, message));
        code = errors[0]["code"] ?? null;
      } else {
        message = pyStr(pyOr(data["message"] ?? null, data["error_description"] ?? null, data["error"] ?? null, message));
        code = pyOr(data["code"] ?? null, pyOr(data["message"] ?? null) ? (data["error"] ?? null) : null);
      }
    } else if (text) {
      message = pySlice(text, 300);
    }
    if (resp.status === 401) message += " (check WISE_API_TOKEN; some endpoints are not available to personal tokens)";
    return [redactText(pySlice(message, 500), [this.settings.token]), code];
  }
}
