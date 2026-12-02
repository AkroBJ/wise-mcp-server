/** Exception hierarchy. Every message here is safe to show to the MCP client (no secrets). */

import { pyStr, pyTruthy } from "./py.js";

/** Base class for all errors raised by this package. */
export class WiseMcpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** Invalid or missing configuration. */
export class ConfigError extends WiseMcpError {}

/** A request was refused by the local permission policy (before any network call). */
export class PolicyError extends WiseMcpError {}

/** A local amount cap (per transaction or per day) would be exceeded. */
export class LimitError extends WiseMcpError {}

/** A two-step confirmation token is missing, invalid, expired, reused or bound to other params. */
export class ConfirmationError extends WiseMcpError {}

/** Wise requires Strong Customer Authentication (SCA) and it could not be completed. */
export class ScaRequiredError extends WiseMcpError {}

/** The audit log could not be written. Write operations fail closed in that case. */
export class AuditError extends WiseMcpError {}

/** The Wise API returned an error response. */
export class WiseApiError extends WiseMcpError {
  readonly status: number;
  readonly code: unknown;
  readonly traceId: string | null;
  constructor(status: number, message: string, opts: { code?: unknown; traceId?: string | null } = {}) {
    const code = opts.code ?? null;
    const traceId = opts.traceId ?? null;
    const suffix = pyTruthy(code) ? ` (code=${pyStr(code)})` : "";
    const trace = traceId ? ` [x-trace-id=${traceId}]` : "";
    super(`Wise API error ${status}: ${message}${suffix}${trace}`);
    this.status = status;
    this.code = code;
    this.traceId = traceId;
  }
}

/** A tool error whose message is shown to the client as is (mcp ToolError). */
export class ToolError extends Error {}
