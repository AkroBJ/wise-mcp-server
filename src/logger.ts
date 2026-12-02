/**
 * Logger that ONLY writes to stderr.
 *
 * CRITICAL: MCP over stdio uses stdout for JSON-RPC messages. Any other output on stdout
 * corrupts the protocol. Format and threshold follow the Python implementation
 * (WISE_LOG_LEVEL, default WARNING).
 */

const LEVELS: Record<string, number> = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40, CRITICAL: 50 };
let silenced = false;

/** Stop all logging: stderr is dead (EPIPE/EIO). */
export function silenceLogger(): void {
  silenced = true;
}

function threshold(): number {
  const lvl = (process.env["WISE_LOG_LEVEL"] ?? "WARNING").toUpperCase();
  return LEVELS[lvl] ?? LEVELS["WARNING"];
}

function write(level: string, name: string, message: string, args: unknown[]): void {
  if (silenced || LEVELS[level] < threshold()) return;
  const ts = new Date().toISOString().replace("T", " ").replace("Z", "");
  try {
    console.error(`${ts} ${level} ${name}: ${message}`, ...args);
  } catch {
    silenced = true;
  }
}

export const logger = {
  debug: (message: string, ...args: unknown[]) => write("DEBUG", "wise_mcp", message, args),
  info: (message: string, ...args: unknown[]) => write("INFO", "wise_mcp", message, args),
  warning: (message: string, ...args: unknown[]) => write("WARNING", "wise_mcp", message, args),
  error: (message: string, ...args: unknown[]) => write("ERROR", "wise_mcp.tools", message, args),
};
