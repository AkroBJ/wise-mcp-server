#!/usr/bin/env node
/**
 * Command line entry point: `wise-mcp-server` (stdio server) and `wise-mcp-server --print-policy`.
 *
 * IMPORTANT: stdout is the MCP stdio channel. Logs go to stderr only (logger.ts).
 */

import { pathToFileURL } from "node:url";
import { Settings } from "./config.js";
import { ConfigError } from "./errors.js";
import { logger, silenceLogger } from "./logger.js";
import { pyJsonDumps } from "./py.js";
import { buildServer } from "./server.js";
import { sortedDict } from "./tools/common.js";
import { PyStdioServerTransport } from "./transport.js";
import { SERVER_VERSION } from "./version.js";

export const PROG = "wise-mcp-server";

export function policyReport(settings: Settings): Record<string, unknown> {
  const { app } = buildServer(settings);
  const report = app.policy.describe();
  const caps = (m: Settings["maxAmountPerTx"]) =>
    m && m.size > 0 ? Object.fromEntries([...m].map(([k, v]) => [k, v.toString()])) : null;
  Object.assign(report, {
    version: SERVER_VERSION,
    environment: settings.sandbox ? "sandbox" : "production",
    base_url: settings.baseUrl,
    token_configured: Boolean(settings.token),
    allowed_recipient_ids:
      settings.allowedRecipientIds !== null ? [...settings.allowedRecipientIds].sort((a, b) => a - b) : null,
    max_amount_per_tx: caps(settings.maxAmountPerTx),
    max_amount_per_day: caps(settings.maxAmountPerDay),
    audit_log: settings.auditPath,
    sca_private_key_configured: settings.scaPrivateKeyPath !== null,
    registered_tools: sortedDict(app.registeredTools),
    disabled_tools: sortedDict(app.skippedTools),
  });
  return report;
}

const pyBool = (b: unknown) => (b ? "True" : "False");
const pyShow = (v: unknown): string => {
  if (v === null || v === undefined) return "None";
  if (Array.isArray(v)) return `[${v.join(", ")}]`;
  if (typeof v === "object") {
    return `{${Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `'${k}': '${String(x)}'`)
      .join(", ")}}`;
  }
  return String(v);
};

export function printHuman(report: Record<string, unknown>, write: (s: string) => void): void {
  write(`${PROG} ${report["version"]}  (${report["environment"]}: ${report["base_url"]})\n`);
  write(`token configured: ${pyBool(report["token_configured"])}   read-only mode: ${pyBool(report["read_only_mode"])}\n`);
  write(`audit log: ${report["audit_log"]}\n\n`);
  write(`${"SCOPE".padEnd(17)}${"STATE".padEnd(10)}${"MONEY".padEnd(7)}TOOLS\n`);
  const registered = report["registered_tools"] as Record<string, string>;
  const disabled = report["disabled_tools"] as Record<string, string>;
  for (const s of report["scopes"] as Record<string, unknown>[]) {
    const tools = Object.entries({ ...registered, ...disabled }).filter(([, sc]) => sc === s["scope"]);
    write(
      `${String(s["scope"]).padEnd(17)}${String(s["state"]).padEnd(10)}${(s["money_moving"] ? "yes" : "").padEnd(7)}${tools.length}\n`,
    );
  }
  write("\nallowed profile ids:   " + pyShow(report["allowed_profile_ids"]) + "\n");
  write("allowed recipient ids: " + pyShow(report["allowed_recipient_ids"]) + "\n");
  write("max amount per tx:     " + pyShow(report["max_amount_per_tx"]) + "\n");
  write("max amount per day:    " + pyShow(report["max_amount_per_day"]) + "\n");
  write(`\nregistered tools (${Object.keys(registered).length}): ` + Object.keys(registered).join(", ") + "\n");
}

const USAGE = `usage: ${PROG} [-h] [--version] [--print-policy] [--json]`;
const HELP = `${USAGE}

Secure MCP server for the Wise API (stdio).

options:
  -h, --help      show this help message and exit
  --version       show program's version number and exit
  --print-policy  Print effective permissions and exit.
  --json          With --print-policy: machine-readable output.
`;

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
  env: Record<string, string | undefined>;
}

/** Returns the exit code, or null when the stdio server was started (keeps running). */
export async function main(argv: string[], io: Io): Promise<number | null> {
  let printPolicy = false;
  let json = false;
  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") {
      io.out(HELP);
      return 0;
    }
    if (arg === "--version") {
      io.out(`${PROG} ${SERVER_VERSION}\n`);
      return 0;
    }
    if (arg === "--print-policy") printPolicy = true;
    else if (arg === "--json") json = true;
    else {
      io.err(`${USAGE}\n${PROG}: error: unrecognized arguments: ${argv.filter((a) => !["--print-policy", "--json"].includes(a)).join(" ")}\n`);
      return 2;
    }
  }
  let settings: Settings;
  try {
    settings = Settings.fromEnv(io.env);
  } catch (exc) {
    if (exc instanceof ConfigError) {
      io.err(`${PROG}: configuration error: ${exc.message}\n`);
      return 2;
    }
    throw exc;
  }
  if (printPolicy) {
    const report = policyReport(settings);
    if (json) io.out(pyJsonDumps(report, { indent: 2 }) + "\n");
    else printHuman(report, io.out);
    return 0;
  }
  if (!settings.token) {
    io.err(`${PROG}: WISE_API_TOKEN is not set\n`);
    return 2;
  }
  const { server, app } = buildServer(settings);
  logger.info(`Starting ${PROG} ${SERVER_VERSION} with scopes ${JSON.stringify([...app.policy.effective].sort())}`);
  const transport = new PyStdioServerTransport();
  await server.connect(transport);
  return null;
}

const BROKEN_PIPE = new Set(["EPIPE", "EIO", "ERR_STREAM_DESTROYED"]);
const isBrokenPipe = (err: unknown) => BROKEN_PIPE.has((err as NodeJS.ErrnoException | undefined)?.code ?? "");

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(entry).href || /[\\/]dist[\\/]index\.(m?js)$/.test(entry);
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.stderr.on("error", (err) => {
    if (isBrokenPipe(err)) silenceLogger();
  });
  process.stdout.on("error", (err) => {
    if (isBrokenPipe(err)) process.exit(0);
  });
  process.on("uncaughtException", (err) => {
    if (isBrokenPipe(err)) {
      silenceLogger();
      return;
    }
    logger.error("[FATAL] uncaughtException:", err instanceof Error ? (err.stack ?? err.message) : String(err));
  });
  process.on("unhandledRejection", (reason) => {
    logger.error("[FATAL] unhandledRejection:", reason instanceof Error ? (reason.stack ?? reason.message) : String(reason));
  });
  const code = await main(process.argv.slice(2), {
    out: (s) => process.stdout.write(s),
    err: (s) => process.stderr.write(s),
    env: process.env,
  });
  if (code !== null) {
    process.exitCode = code;
  } else {
    // The MCP client closed stdin: shut down instead of lingering as an orphan.
    process.stdin.on("end", () => process.exit(0));
    process.stdin.on("close", () => process.exit(0));
  }
}
