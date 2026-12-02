/**
 * Minimal raw JSON-RPC stdio client. Arguments are sent as raw JSON text (so `10.0` stays a
 * float on the wire), responses are parsed with the Python-compatible parser for comparison.
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { parseJsonPy } from "../../py.js";

export class RawClient {
  private proc: ChildProcessWithoutNullStreams;
  private buf = "";
  private nextId = 1;
  private pending = new Map<number, (msg: unknown) => void>();
  stderr = "";
  exited: Promise<number | null>;

  constructor(cmd: string, args: string[], env: Record<string, string>) {
    this.proc = spawn(cmd, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    this.proc.stdout.setEncoding("utf-8");
    this.proc.stderr.setEncoding("utf-8");
    this.proc.stdout.on("data", (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        if (!line.trim()) continue;
        const msg = parseJsonPy(line) as { id?: number };
        if (typeof msg.id === "number" && this.pending.has(msg.id)) {
          this.pending.get(msg.id)!(msg);
          this.pending.delete(msg.id);
        }
      }
    });
    this.proc.stderr.on("data", (d: string) => (this.stderr += d));
    this.exited = new Promise((res) => this.proc.on("exit", (code) => res(code)));
  }

  /** Send a request whose params are given as raw JSON text. */
  requestRaw(method: string, paramsJson: string, timeoutMs = 20000): Promise<unknown> {
    const id = this.nextId++;
    const line = `{"jsonrpc":"2.0","id":${id},"method":${JSON.stringify(method)},"params":${paramsJson}}\n`;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout waiting for ${method}; stderr:\n${this.stderr}`)), timeoutMs);
      this.pending.set(id, (m) => {
        clearTimeout(t);
        resolve(m);
      });
      this.proc.stdin.write(line);
    });
  }

  notify(method: string, paramsJson = "{}"): void {
    this.proc.stdin.write(`{"jsonrpc":"2.0","method":${JSON.stringify(method)},"params":${paramsJson}}\n`);
  }

  async initialize(): Promise<unknown> {
    const r = await this.requestRaw(
      "initialize",
      '{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"ab","version":"1"}}',
    );
    this.notify("notifications/initialized");
    return r;
  }

  async close(): Promise<void> {
    this.proc.stdin.end();
    const timer = setTimeout(() => this.proc.kill("SIGKILL"), 5000);
    await this.exited;
    clearTimeout(timer);
  }
}
