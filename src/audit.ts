/** Append-only JSONL audit log of every write attempt (allowed or blocked). */

import fs from "node:fs";
import path from "node:path";
import { AuditError } from "./errors.js";
import { pyJsonDumps, strerror } from "./py.js";
import { sanitize } from "./redact.js";

/** Python `datetime.now(UTC).isoformat(timespec="milliseconds")`. */
export function utcIsoMillis(d: Date = new Date()): string {
  return d.toISOString().replace("Z", "+00:00");
}

export class AuditLog {
  constructor(
    readonly path: string,
    private readonly secrets: ReadonlyArray<string | null | undefined> = [],
  ) {}

  record(event: string, fields: Record<string, unknown> = {}): void {
    const entry: Record<string, unknown> = { ts: utcIsoMillis(), event, pid: process.pid };
    Object.assign(entry, sanitize(fields, this.secrets) as Record<string, unknown>);
    const line = pyJsonDumps(entry, { ensureAscii: false, separators: [",", ":"] });
    try {
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      fs.appendFileSync(this.path, line + "\n", { encoding: "utf-8" });
    } catch (exc) {
      throw new AuditError(`Cannot write audit log at ${this.path}: ${strerror(exc)}`);
    }
  }
}
