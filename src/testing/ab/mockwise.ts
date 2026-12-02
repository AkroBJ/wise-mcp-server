/** A scripted stand-in for api.wise.com that records every request (A/B harness). */

import http from "node:http";
import type { AddressInfo } from "node:net";

export interface MockResponse {
  status?: number;
  /** raw body text (keeps "10.0" exactly as Wise would send it) */
  body?: string;
  /** convenience: JSON body built with JSON.stringify */
  json?: unknown;
  headers?: Record<string, string>;
}

export interface MockRoute {
  method: string;
  /** exact path, or a RegExp source when it starts with "^" */
  path: string;
  /** responses served in order; the last one repeats */
  responses: MockResponse[];
}

export interface RecordedRequest {
  method: string;
  path: string;
  query: [string, string][];
  headers: Record<string, string>;
  body: string;
}

const KEPT_HEADERS = ["authorization", "content-type", "x-idempotence-uuid", "x-2fa-approval", "x-signature", "accept"];

export class MockWise {
  private server: http.Server;
  private routes: MockRoute[] = [];
  private served = new Map<MockRoute, number>();
  requests: RecordedRequest[] = [];
  url = "";

  constructor() {
    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const u = new URL(req.url ?? "/", "http://mock");
        const headers: Record<string, string> = {};
        for (const h of KEPT_HEADERS) {
          const v = req.headers[h];
          if (typeof v === "string") headers[h] = v;
        }
        this.requests.push({
          method: req.method ?? "",
          path: u.pathname,
          query: [...u.searchParams.entries()],
          headers,
          body: Buffer.concat(chunks).toString("utf-8"),
        });
        const route = this.routes.find(
          (r) =>
            r.method === req.method &&
            (r.path.startsWith("^") ? new RegExp(r.path).test(u.pathname) : r.path === u.pathname),
        );
        if (!route) {
          res.writeHead(599, { "content-type": "application/json" });
          res.end(JSON.stringify({ message: `UNMOCKED ${req.method} ${u.pathname}` }));
          return;
        }
        const n = this.served.get(route) ?? 0;
        this.served.set(route, n + 1);
        const r = route.responses[Math.min(n, route.responses.length - 1)];
        const body = r.body ?? (r.json !== undefined ? JSON.stringify(r.json) : "");
        const hdrs: Record<string, string> = { ...(r.headers ?? {}) };
        if (r.json !== undefined && !Object.keys(hdrs).some((k) => k.toLowerCase() === "content-type")) {
          hdrs["content-type"] = "application/json";
        }
        res.writeHead(r.status ?? 200, hdrs);
        res.end(body);
      });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((res) => this.server.listen(0, "127.0.0.1", () => res()));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  reset(routes: MockRoute[]): void {
    this.routes = routes;
    this.served = new Map();
    this.requests = [];
  }

  async stop(): Promise<void> {
    await new Promise<void>((res) => this.server.close(() => res()));
  }
}
