/** Shared test helpers: a respx-like fetch mock and server factories (no network). */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Settings } from "../config.js";
import { buildServer, type BuiltServer } from "../server.js";
import type { App } from "../tools/common.js";

export const TOKEN = "test-token-DO-NOT-LEAK-123";
export const BASE = "https://api.wise.com";
export const ALL_BUT_TRANSFERS = "invoices,webhooks,recipients,quotes,balance_moves";
export const EVERYTHING = "invoices,webhooks,recipients,quotes,transfers,transfer_funding,batch_transfers,balance_moves";

export interface MockCall {
  method: string;
  url: URL;
  path: string;
  headers: Headers;
  body: string;
}

type Handler = Response | ((call: MockCall) => Response | Promise<Response>);

export function res(status = 200, json?: unknown, headers: Record<string, string> = {}): Response {
  if (json === undefined) return new Response(status === 204 ? null : "", { status, headers });
  return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json", ...headers } });
}

export function text(status: number, body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

export class MockRoute {
  calls: MockCall[] = [];
  private handlers: Handler[] = [];
  constructor(
    readonly method: string,
    readonly path: string,
  ) {}
  /** respx `.mock(return_value=...)` or `.mock(side_effect=[...])` */
  mock(...handlers: Handler[]): MockRoute {
    this.handlers = handlers;
    return this;
  }
  get called(): boolean {
    return this.calls.length > 0;
  }
  get callCount(): number {
    return this.calls.length;
  }
  async respond(call: MockCall): Promise<Response> {
    this.calls.push(call);
    const h = this.handlers[Math.min(this.calls.length - 1, this.handlers.length - 1)];
    const r = typeof h === "function" ? await h(call) : h;
    return r.clone();
  }
}

/** respx-like router used as the client's fetch. Unmatched requests throw (assert_all_mocked). */
export class MockRouter {
  routes: MockRoute[] = [];
  calls: MockCall[] = [];
  private catchAll: MockRoute | null = null;

  route(method: string, p: string): MockRoute {
    const r = new MockRoute(method, p);
    this.routes.push(r);
    return r;
  }
  get(p: string) {
    return this.route("GET", p);
  }
  post(p: string) {
    return this.route("POST", p);
  }
  put(p: string) {
    return this.route("PUT", p);
  }
  patch(p: string) {
    return this.route("PATCH", p);
  }
  delete(p: string) {
    return this.route("DELETE", p);
  }
  /** respx `router.route()` without filters: matches everything not matched before. */
  any(): MockRoute {
    this.catchAll = new MockRoute("*", "*");
    return this.catchAll;
  }

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const call: MockCall = {
      method: (init.method ?? "GET").toUpperCase(),
      url: u,
      path: u.pathname,
      headers: new Headers(init.headers as Record<string, string>),
      body: typeof init.body === "string" ? init.body : "",
    };
    this.calls.push(call);
    const r = this.routes.find((x) => x.method === call.method && x.path === call.path) ?? this.catchAll;
    if (!r) throw new Error(`MOCK: ${call.method} ${call.path} not mocked!`);
    return r.respond(call);
  };
}

export function tmpDir(prefix = "wise-test-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeSettings(env: Record<string, string> = {}, dataDir = tmpDir()): Settings {
  return Settings.fromEnv({ WISE_API_TOKEN: TOKEN, WISE_DATA_DIR: path.join(dataDir, "data"), ...env });
}

export interface TestServer {
  server: BuiltServer;
  app: App;
  router: MockRouter;
  call(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
}

export function makeServer(env: Record<string, string> = {}, opts: { enforceScopes?: boolean; baseUrl?: string } = {}): TestServer {
  const router = new MockRouter();
  const server = buildServer(makeSettings(env), {
    fetch: router.fetch,
    sleep: async () => undefined,
    enforceScopes: opts.enforceScopes ?? true,
    baseUrl: opts.baseUrl,
  });
  return { server, app: server.app, router, call: (name, args = {}) => server.callTool(name, args) };
}

export function auditLines(app: App): Record<string, unknown>[] {
  const p = app.settings.auditPath;
  if (!fs.existsSync(p)) return [];
  return fs
    .readFileSync(p, "utf-8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

export function writesSent(router: MockRouter): string[] {
  return router.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`);
}

export function textOf(r: CallToolResult): string {
  return (r.content?.[0] as { text?: string } | undefined)?.text ?? "";
}

export function sc(r: CallToolResult): Record<string, unknown> {
  return (r.structuredContent ?? {}) as Record<string, unknown>;
}
