// Port of tests/test_cli.py
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { main } from "./index.js";
import { TOKEN, tmpDir } from "./testing/helpers.js";

function run(argv: string[], env: Record<string, string>) {
  let out = "";
  let err = "";
  return main(argv, { out: (s) => (out += s), err: (s) => (err += s), env }).then((code) => ({ code, out, err }));
}

describe("cli", () => {
  it("--print-policy --json and human output", async () => {
    const env = {
      WISE_API_TOKEN: TOKEN,
      WISE_DATA_DIR: tmpDir(),
      WISE_ENABLE: "invoices,webhooks,recipients,quotes,balance_moves",
      WISE_DENY: "transfers,batch_transfers",
    };
    const r = await run(["--print-policy", "--json"], env);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain(TOKEN);
    const report = JSON.parse(r.out);
    expect(report["token_configured"]).toBe(true);
    expect(report["disabled_tools"]).toHaveProperty("execute_fund_transfer");
    expect(report["registered_tools"]).toHaveProperty("execute_balance_move");
    const h = await run(["--print-policy"], env);
    expect(h.code).toBe(0);
    expect(h.out).toContain("DENIED");
  });

  it("configuration error exit code", async () => {
    const r = await run([], { WISE_ENABLE: "everything" });
    expect(r.code).toBe(2);
    expect(r.err).toContain("unknown scope");
  });

  it("missing token", async () => {
    expect((await run([], {})).code).toBe(2);
  });

  it("--version and unknown arguments", async () => {
    expect((await run(["--version"], {})).out).toMatch(/^wise-mcp-server \d+\.\d+\.\d+\n$/);
    const bad = await run(["--nope"], {});
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("unrecognized arguments: --nope");
  });

  const dist = path.join(import.meta.dirname, "dist", "index.js");
  it.skipIf(!fs.existsSync(dist))("stdio server lists tools through the official client (built dist/)", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [dist],
      env: { WISE_API_TOKEN: "x", WISE_DATA_DIR: tmpDir(), PATH: process.env["PATH"] ?? "" },
    });
    const client = new Client({ name: "test", version: "1" });
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    expect(tools.length).toBeGreaterThanOrEqual(25);
    const r = await client.callTool({ name: "get_permissions", arguments: {} });
    expect(r.isError).toBe(false);
    await client.close();
  });
});
