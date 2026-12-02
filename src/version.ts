/**
 * The server version reported over MCP and by `--version` / `--print-policy`.
 * Inlined because the MCPB bundle ships a minimal dist/package.json without a version.
 * Bump with package.json, package-lock.json and manifest.json; version.test.ts fails if they disagree.
 */
export const SERVER_VERSION = "1.0.0";

/** The Python release this port reproduces feature for feature. */
export const PARITY_WITH = "wise-mcp 0.2.0";
