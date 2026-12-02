/**
 * A/B differential test: Python reference server (A) vs. this TypeScript server (B).
 *
 * Both servers run as real stdio processes with the same environment against the same scripted
 * Wise mock. For every scenario the following must be identical after normalising values that
 * are random by design (confirmation tokens, generated UUIDs, "now"-based dates, temp paths):
 *
 * - initialize instructions, tools/list (names, titles, descriptions, schemas, annotations)
 * - every tools/call result (isError, text content byte for byte, structuredContent)
 * - every HTTP request sent to Wise (method, path, query, relevant headers, JSON body incl. int/float)
 * - the audit log, the daily spend state file and the retry delays
 * - CLI: --print-policy (human and JSON), --version format, configuration errors (text + exit code)
 *
 * Requires the Python reference implementation:
 *   WISE_AB_PYTHON=/path/to/venv/bin/python  (with wise_mcp 0.2.0 importable)
 * Without it the suite is skipped. Run: npm run build && WISE_AB_PYTHON=... npx vitest run testing/ab.test.ts
 */

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PyFloat, isPlainObject, parseJsonPy, pyJsonDumps } from "../py.js";
import { MockWise, type RecordedRequest } from "./ab/mockwise.js";
import { RawClient } from "./ab/rawclient.js";
import { BAD_CONFIGS, CONFIG_VARIANTS, SCENARIOS, type Scenario } from "./ab/scenarios.js";

const PY = process.env["WISE_AB_PYTHON"];
const HERE = import.meta.dirname;
/** Unbundled build used by the harness (dist/ may hold the single-file MCPB bundle). */
const DIST = path.join(HERE, "..", ".ab-build");
const TOKEN = "tok-SECRET-123";
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;
// A random UUID may contain 7+ consecutive digits, which the audit redaction masks ("d***2052-...").
const MASKED_UUID_RE = /(?<![\w*])[0-9a-f*]{8}-[0-9a-f*]{4}-[0-9a-f*]{4}-[0-9a-f*]{4}-[0-9a-f*]{12}(?![\w*])/g;
const ISO_RE = /\b(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z\b/g;

const report: {
  scenario: string;
  calls: number;
  requests: number;
  auditLines: number;
  ok: boolean;
  diff?: string;
  outcomes?: string[];
}[] = [];
let shared = "";
let mock: MockWise;
let started = 0;

function baseEnv(dataDir: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of ["PATH", "HOME", "LANG", "SYSTEMROOT", "TMPDIR"]) if (process.env[k]) env[k] = process.env[k]!;
  env["WISE_API_TOKEN"] = TOKEN;
  env["WISE_DATA_DIR"] = dataDir;
  env["PYTHONUNBUFFERED"] = "1";
  for (const [k, v] of Object.entries(extra)) env[k] = v.replaceAll("{DATA}", dataDir).replaceAll("{SHARED}", shared);
  return env;
}

interface RunResult {
  init: unknown;
  tools: unknown;
  calls: unknown[];
  requests: RecordedRequest[];
  audit: unknown[];
  spend: unknown;
  sleeps: number[];
  root: string;
  tokens: string[];
  expiries: string[];
}

function substituteToken(args: string, token: string): string {
  const obj = parseJsonPy(args) as Record<string, unknown>;
  obj["confirmation_token"] = token;
  return pyJsonDumps(obj, { ensureAscii: false });
}

async function runImpl(impl: "A" | "B", sc: Scenario): Promise<RunResult> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `ab-${impl}-`));
  const data = path.join(root, "data");
  fs.mkdirSync(data, { recursive: true });
  for (const d of sc.dirs ?? []) fs.mkdirSync(d.replaceAll("{DATA}", data), { recursive: true });
  for (const [p, content] of Object.entries(sc.files ?? {})) {
    const fp = p.replaceAll("{DATA}", data).replaceAll("{SHARED}", shared);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, content);
  }
  mock.reset(sc.routes ?? []);
  const env = { ...baseEnv(data, sc.env), AB_BASE_URL: mock.url };
  const client =
    impl === "A"
      ? new RawClient(PY!, [path.join(HERE, "ab", "py_server.py")], env)
      : new RawClient(process.execPath, [path.join(HERE, "ab", "ts_server.mjs")], env);
  const init = ((await client.initialize()) as { result: { instructions?: string } }).result.instructions;
  const tools = ((await client.requestRaw("tools/list", "{}")) as { result: { tools: unknown } }).result.tools;
  const calls: unknown[] = [];
  const structured: unknown[] = [];
  const tokens: string[] = [];
  const expiries: string[] = [];
  for (const step of sc.steps) {
    let argsJson = step.argsRaw ?? JSON.stringify(step.args ?? {});
    if (step.tokenFrom !== undefined) {
      const prev = structured[step.tokenFrom] as Record<string, unknown> | undefined;
      let token = String(prev?.["confirmation_token"] ?? "missing-token-xxxx");
      if (step.tamper === "flip-mac") token = token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA");
      if (step.tamper === "garbage") token = "not.a.valid.token.at.all";
      argsJson = substituteToken(argsJson, token);
    }
    const resp = (await client.requestRaw("tools/call", `{"name":${JSON.stringify(step.tool)},"arguments":${argsJson}}`)) as {
      result?: Record<string, unknown>;
      error?: unknown;
    };
    const result = resp.result ?? { jsonrpcError: resp.error };
    delete result["_meta"];
    delete result["resultType"];
    const sc2 = result["structuredContent"] as Record<string, unknown> | undefined;
    if (sc2 && typeof sc2["confirmation_token"] === "string") {
      tokens.push(sc2["confirmation_token"] as string);
      expiries.push(String(sc2["expires_at_epoch"]));
    }
    structured.push(sc2);
    calls.push(result);
  }
  await client.close();
  const auditPath = sc.env?.["WISE_AUDIT_LOG"] ? sc.env["WISE_AUDIT_LOG"].replaceAll("{DATA}", data) : path.join(data, "audit.jsonl");
  const audit = fs.existsSync(auditPath) && fs.statSync(auditPath).isFile()
    ? fs.readFileSync(auditPath, "utf-8").split("\n").filter(Boolean).map((l) => parseJsonPy(l))
    : [];
  const spendPath = path.join(data, "daily-spend.json");
  const spend = fs.existsSync(spendPath) ? fs.readFileSync(spendPath, "utf-8") : null;
  const sleeps = [...client.stderr.matchAll(/^AB-SLEEP (\S+)$/gm)].map((m) => Number(m[1]));
  return { init, tools, calls, requests: [...mock.requests], audit, spend, sleeps, root, tokens, expiries };
}

/** Replace values that are random by design so A and B can be compared. */
function normalizer(r: RunResult, knownUuids: Set<string>) {
  const today = new Date().toISOString().slice(0, 10);
  const nowMs = started;
  const fixTimestamps = (s: string): string =>
    s.replace(ISO_RE, (m) => {
      const t = Date.parse(m);
      const days = Math.round((t - nowMs) / 86400000);
      const rest = Math.abs(t - nowMs - days * 86400000);
      return Math.abs(t - nowMs) < 400 * 86400000 && rest < 10 * 60 * 1000 ? `<NOW${days >= 0 ? "+" : ""}${days}d>` : m;
    });
  const str = (s: string): string => {
    let out = s.replaceAll(r.root, "<ROOT>");
    for (const t of r.tokens) out = out.replaceAll(t, "<token>");
    for (const e of r.expiries) out = out.replaceAll(e, "<exp>");
    out = out.replace(UUID_RE, (u) => (knownUuids.has(u) ? u : "<uuid>"));
    out = out.replace(MASKED_UUID_RE, (u) => (u.includes("*") ? "<uuid>" : u));
    return fixTimestamps(out).replaceAll(today, "<today>");
  };
  const value = (v: unknown, key = ""): unknown => {
    if (typeof v === "string") return key === "confirmation_token" ? "<token>" : str(v);
    if (key === "expires_at_epoch") return "<exp>";
    if (Array.isArray(v)) return v.map((x) => value(x));
    if (v instanceof PyFloat) return v;
    if (isPlainObject(v)) {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) o[str(k)] = value(x, k);
      return o;
    }
    return v;
  };
  return { str, value };
}

function canon(r: RunResult, knownUuids: Set<string>): Record<string, unknown> {
  const n = normalizer(r, knownUuids);
  return {
    instructions: r.init,
    tools: r.tools,
    calls: r.calls.map((c) => n.value(c)),
    requests: r.requests.map((q) => ({
      method: q.method,
      path: q.path,
      query: q.query.map(([k, v]) => [k, n.str(v)]),
      headers: Object.fromEntries(Object.entries(q.headers).map(([k, v]) => [k, n.str(v)])),
      body: q.body ? n.value(safeParse(q.body)) : null,
    })),
    audit: r.audit.map((line) => {
      const l = { ...(line as Record<string, unknown>) };
      delete l["ts"];
      delete l["pid"];
      return n.value(l);
    }),
    spend: r.spend === null ? null : n.value(safeParse(r.spend)),
    sleeps: r.sleeps,
  };
}

function safeParse(s: string): unknown {
  try {
    return parseJsonPy(s);
  } catch {
    return { __raw__: s };
  }
}

function firstDiff(a: unknown, b: unknown, p = "$"): string | null {
  // Object key order carries no meaning in JSON; text content is a string and stays byte-exact.
  const ja = pyJsonDumps(a, { ensureAscii: false, sortKeys: true });
  const jb = pyJsonDumps(b, { ensureAscii: false, sortKeys: true });
  if (ja === jb) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const d = firstDiff(a[i], b[i], `${p}[${i}]`);
      if (d) return d;
    }
  } else if (isPlainObject(a) && isPlainObject(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff(a[k], b[k], `${p}.${k}`);
      if (d) return d;
    }
  }
  return `${p}\n  A (python): ${ja.slice(0, 1500)}\n  B (ts):     ${jb.slice(0, 1500)}`;
}

describe.skipIf(!PY)("A/B: Python reference vs TypeScript port", () => {
  beforeAll(async () => {
    const tsc = spawnSync(process.execPath, [path.join(HERE, "..", "node_modules", "typescript", "bin", "tsc"), "-p", path.join(HERE, ".."), "--outDir", DIST], {
      encoding: "utf-8",
    });
    if (tsc.status !== 0) throw new Error(`tsc failed:\n${tsc.stdout}${tsc.stderr}`);
    started = Date.now();
    shared = fs.mkdtempSync(path.join(os.tmpdir(), "ab-shared-"));
    const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    fs.writeFileSync(path.join(shared, "sca.pem"), privateKey.export({ type: "pkcs8", format: "pem" }));
    fs.writeFileSync(path.join(shared, "not-a-key.pem"), "-----BEGIN PRIVATE KEY-----\nnope\n-----END PRIVATE KEY-----\n");
    mock = new MockWise();
    await mock.start();
  });

  afterAll(async () => {
    await mock?.stop();
    const dir = path.join(HERE, "ab-artifacts");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
  });

  for (const sc of SCENARIOS) {
    it(sc.name, async () => {
      const knownUuids = new Set<string>(JSON.stringify(sc).match(UUID_RE) ?? []);
      const a = await runImpl("A", sc);
      const b = await runImpl("B", sc);
      const ca = canon(a, knownUuids);
      const cb = canon(b, knownUuids);
      const diff = firstDiff(ca, cb);
      report.push({
        scenario: sc.name,
        calls: sc.steps.length,
        requests: a.requests.length,
        auditLines: a.audit.length,
        ok: diff === null,
        diff: diff ?? undefined,
        outcomes: (ca["calls"] as Record<string, unknown>[]).map((c, i) => {
          const text = ((c["content"] as { text?: string }[] | undefined)?.[0]?.text ?? "").replace(/\s+/g, " ");
          return `${sc.steps[i].tool}: ${c["isError"] ? "ERROR " + text.slice(0, 110) : "ok " + text.slice(0, 60)}`;
        }),
      });
      expect(diff, diff ?? "").toBeNull();
    });
  }

  it("tools/list and get_permissions are identical for every config variant", async () => {
    // Without a token no server starts (covered by the CLI test below).
    for (const env of CONFIG_VARIANTS.filter((e) => e["WISE_API_TOKEN"] !== "")) {
      const sc: Scenario = { name: "variant", env, steps: [{ tool: "get_permissions" }] };
      const a = canon(await runImpl("A", sc), new Set());
      const b = canon(await runImpl("B", sc), new Set());
      const diff = firstDiff(a, b);
      expect(diff, `${JSON.stringify(env)}\n${diff}`).toBeNull();
    }
  });

  const cli = (impl: "A" | "B", args: string[], env: Record<string, string>) => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "ab-cli-"));
    const e = baseEnv(data, env);
    const r =
      impl === "A"
        ? spawnSync(PY!, ["-m", "wise_mcp", ...args], { env: e, encoding: "utf-8" })
        : spawnSync(process.execPath, [path.join(DIST, "index.js"), ...args], { env: e, encoding: "utf-8" });
    const norm = (s: string) =>
      s
        .replaceAll(data, "<DATA>")
        .replace(/^wise-mcp 0\.2\.0 /m, "<PROG> <VERSION> ")
        .replace(/^wise-mcp-server 1\.0\.0 /m, "<PROG> <VERSION> ")
        .replace(/"version": "0\.2\.0"/, '"version": "<VERSION>"')
        .replace(/"version": "1\.0\.0"/, '"version": "<VERSION>"')
        .replaceAll("wise-mcp-server:", "<PROG>:")
        .replaceAll("wise-mcp:", "<PROG>:");
    return { status: r.status, stdout: norm(r.stdout), stderr: norm(r.stderr) };
  };

  it("CLI --print-policy (human and --json) is identical for every config variant", () => {
    for (const env of CONFIG_VARIANTS) {
      for (const args of [["--print-policy"], ["--print-policy", "--json"]]) {
        const a = cli("A", args, env);
        const b = cli("B", args, env);
        expect(b, `${JSON.stringify(env)} ${args.join(" ")}`).toEqual(a);
      }
    }
  });

  it("CLI refuses invalid configuration with the same message and exit code", () => {
    for (const env of BAD_CONFIGS) {
      const a = cli("A", ["--print-policy"], env);
      const b = cli("B", ["--print-policy"], env);
      expect(b, JSON.stringify(env)).toEqual(a);
      expect(a.status).toBe(2);
    }
    const a = cli("A", [], { WISE_API_TOKEN: "" });
    const b = cli("B", [], { WISE_API_TOKEN: "" });
    expect(b).toEqual(a);
  });
});
