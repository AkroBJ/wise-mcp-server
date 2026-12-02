// The Claude Desktop extension manifest: valid wiring and safe defaults.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Settings } from "./config.js";
import { MONEY_MOVING_SCOPES } from "./policy.js";
import { makeServer, tmpDir } from "./testing/helpers.js";

const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "manifest.json"), "utf-8"));
const KNOWN_ENV = new Set([
  "WISE_API_TOKEN",
  "WISE_ENABLE",
  "WISE_DENY",
  "WISE_READ_ONLY",
  "WISE_ALLOWED_PROFILE_IDS",
  "WISE_ALLOWED_RECIPIENT_IDS",
  "WISE_MAX_AMOUNT_PER_TX",
  "WISE_MAX_AMOUNT_PER_DAY",
  "WISE_SCA_PRIVATE_KEY_PATH",
  "WISE_SANDBOX",
]);

/** The environment Claude Desktop builds from the manifest with all defaults. */
function defaultEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(manifest.server.mcp_config.env as Record<string, string>)) {
    env[k] = v.replace(/\$\{user_config\.(\w+)\}/g, (_m, key: string) => {
      if (key === "api_token") return "tok";
      return String(manifest.user_config[key].default ?? "");
    });
  }
  return env;
}

describe("manifest", () => {
  it("runs the bundled Node entry point", () => {
    expect(manifest.server.type).toBe("node");
    expect(manifest.server.entry_point).toBe("dist/index.js");
    expect(manifest.server.mcp_config.args).toEqual(["${__dirname}/dist/index.js"]);
  });

  it("maps only known environment variables and every user_config key exists", () => {
    for (const [k, v] of Object.entries(manifest.server.mcp_config.env as Record<string, string>)) {
      expect(KNOWN_ENV.has(k), k).toBe(true);
      const key = /\$\{user_config\.(\w+)\}/.exec(v)?.[1];
      expect(key && manifest.user_config[key], k).toBeTruthy();
    }
    expect(manifest.user_config.api_token.sensitive).toBe(true);
  });

  it("defaults parse and allow drafts only (no money-moving tool registered)", () => {
    const env = { ...defaultEnv(), WISE_DATA_DIR: tmpDir() };
    const settings = Settings.fromEnv(env);
    for (const s of MONEY_MOVING_SCOPES) expect(settings.policy().isEnabled(s)).toBe(false);
    const names = (makeServer(env).server.listTools() as { name: string }[]).map((t) => t.name);
    expect(names).toContain("create_transfer");
    expect(names.some((n) => n.startsWith("prepare_") || n.startsWith("execute_"))).toBe(false);
  });
});
