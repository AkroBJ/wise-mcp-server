#!/usr/bin/env node
/**
 * Runtime smoke test without test framework dependencies, for every Node version the server
 * supports (vitest itself needs Node >= 22.12). Starts the built server over stdio like Claude
 * Desktop does and checks the protocol, the tool list, an error path and the Python-compatible
 * number handling (a 0.0 argument must be reported as a float, as the Python server does).
 *
 * Usage: node scripts/smoke-runtime.mjs [path/to/dist/index.js]   (default: ../dist/index.js)
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const entry = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, "..", "..", "dist", "index.js"));
const env = {
  PATH: process.env.PATH ?? "",
  WISE_API_TOKEN: "smoke-token",
  WISE_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "wise-smoke-")),
  WISE_ENABLE: "recipients,quotes,transfers",
  WISE_DENY: "transfer_funding,batch_transfers,balance_moves,invoices,webhooks",
};
const proc = spawn(process.execPath, [entry], { env, stdio: ["pipe", "pipe", "inherit"] });
let buf = "";
const waiting = new Map();
proc.stdout.setEncoding("utf-8");
proc.stdout.on("data", (d) => {
  buf += d;
  let k;
  while ((k = buf.indexOf("\n")) >= 0) {
    const msg = JSON.parse(buf.slice(0, k));
    buf = buf.slice(k + 1);
    waiting.get(msg.id)?.(msg);
  }
});
let id = 0;
const rpc = (method, paramsJson) =>
  new Promise((resolve, reject) => {
    const n = ++id;
    const t = setTimeout(() => reject(new Error(`timeout: ${method}`)), 15000);
    waiting.set(n, (m) => {
      clearTimeout(t);
      resolve(m);
    });
    proc.stdin.write(`{"jsonrpc":"2.0","id":${n},"method":"${method}","params":${paramsJson}}\n`);
  });
const check = (cond, what) => {
  if (!cond) {
    console.error(`FAIL: ${what}`);
    proc.kill();
    process.exit(1);
  }
  console.log(`ok   ${what}`);
};

const init = await rpc("initialize", '{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}');
check(init.result?.serverInfo?.name === "wise-mcp", `initialize on Node ${process.version}`);
proc.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}\n');
const tools = (await rpc("tools/list", "{}")).result.tools.map((t) => t.name);
check(tools.includes("create_transfer") && tools.length === 37, `tools/list (${tools.length} tools, drafts only)`);
check(!tools.some((t) => t.startsWith("prepare_") || t.startsWith("execute_")), "no money-moving tool registered");
const perm = (await rpc("tools/call", '{"name":"get_permissions","arguments":{}}')).result;
check(perm.isError === false && perm.structuredContent.denied_scopes.includes("transfer_funding"), "get_permissions");
const bad = (await rpc("tools/call", '{"name":"list_balances","arguments":{"profile_id":0.0}}')).result;
check(bad.isError === true && bad.content[0].text.includes("input_value=0.0, input_type=float"), "0.0 stays a float (Python-compatible parsing)");
const unknown = (await rpc("tools/call", '{"name":"prepare_fund_transfer","arguments":{}}')).result;
check(unknown.isError === true && unknown.content[0].text === "Unknown tool: prepare_fund_transfer", "funding tool is unknown");
proc.stdin.end();
console.log("smoke test passed");
