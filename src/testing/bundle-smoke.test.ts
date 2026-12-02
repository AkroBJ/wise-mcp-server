/**
 * Smoke test of the shipped artefact: the esbuild bundle in ../dist (what the .mcpb contains),
 * started exactly as Claude Desktop starts it, with the manifest's default settings.
 * With WISE_AB_PYTHON set, its tools/list and get_permissions are compared with the Python server.
 *
 * Run after: npm run build && npm run bundle:mcpb && npm run copy:bundle
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pyJsonDumps } from "../py.js";
import { RawClient } from "./ab/rawclient.js";

const ROOT = path.join(import.meta.dirname, "..", "..");
const BUNDLE = path.join(ROOT, "dist", "index.js");
const PY = process.env["WISE_AB_PYTHON"];
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf-8"));

function manifestEnv(): Record<string, string> {
  const env: Record<string, string> = { PATH: process.env["PATH"] ?? "", WISE_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "bundle-")) };
  for (const [k, v] of Object.entries(manifest.server.mcp_config.env as Record<string, string>)) {
    env[k] = v.replace(/\$\{user_config\.(\w+)\}/g, (_m, key: string) => (key === "api_token" ? "tok-x" : String(manifest.user_config[key].default ?? "")));
  }
  return env;
}

async function probe(cmd: string, args: string[], env: Record<string, string>) {
  const c = new RawClient(cmd, args, env);
  const init = (await c.initialize()) as { result: Record<string, unknown> };
  const tools = ((await c.requestRaw("tools/list", "{}")) as { result: { tools: unknown[] } }).result.tools;
  const perm = ((await c.requestRaw("tools/call", '{"name":"get_permissions","arguments":{}}')) as { result: Record<string, unknown> }).result;
  await c.close();
  delete perm["_meta"];
  delete perm["resultType"];
  return { init: init.result, tools, perm };
}

describe.skipIf(!fs.existsSync(path.join(ROOT, "dist", "index.mjs")))("bundled extension (dist/index.mjs)", () => {
  it("starts with the manifest defaults and offers drafts only", async () => {
    const r = await probe(process.execPath, [BUNDLE], manifestEnv());
    const info = r.init["serverInfo"] as Record<string, unknown>;
    expect(info["name"]).toBe("wise-mcp");
    const names = (r.tools as { name: string }[]).map((t) => t.name);
    expect(names).toContain("create_transfer");
    expect(names.some((n) => n.startsWith("prepare_") || n.startsWith("execute_"))).toBe(false);
    expect(r.perm["isError"]).toBe(false);
  });

  it.skipIf(!PY)("tools/list and get_permissions equal the Python server's", async () => {
    const env = manifestEnv();
    const b = await probe(process.execPath, [BUNDLE], env);
    const a = await probe(PY!, ["-m", "wise_mcp"], env);
    const canon = (x: unknown) => pyJsonDumps(x, { sortKeys: true, ensureAscii: false });
    expect(canon(b.tools)).toBe(canon(a.tools));
    expect(canon(b.perm)).toBe(canon(a.perm));
    expect(b.init["instructions"]).toBe(a.init["instructions"]);
  });
});
