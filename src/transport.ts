/**
 * stdio transport for the MCP server (newline-delimited JSON-RPC on stdin/stdout).
 *
 * Same behaviour as the SDK's StdioServerTransport, with one difference: incoming messages are
 * parsed with `parseJsonPy`, so a number written as `10.0` reaches the tools as a float, the way
 * the Python server receives it. That keeps validation messages and request bodies identical.
 */

import process from "node:process";
import type { Readable, Writable } from "node:stream";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { JSONRPCMessageSchema, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { parseJsonPy, pyJsonDumps } from "./py.js";

const MAX_BUFFER = 10 * 1024 * 1024;

export class PyStdioServerTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  private buffer: Buffer | undefined;
  private started = false;

  constructor(
    private readonly stdin: Readable = process.stdin,
    private readonly stdout: Writable = process.stdout,
  ) {}

  private readonly ondata = (chunk: Buffer): void => {
    const size = (this.buffer?.length ?? 0) + chunk.length;
    if (size > MAX_BUFFER) {
      this.buffer = undefined;
      this.onerror?.(new Error(`ReadBuffer exceeded maximum size of ${MAX_BUFFER} bytes`));
      void this.close();
      return;
    }
    this.buffer = this.buffer ? Buffer.concat([this.buffer, chunk]) : chunk;
    for (;;) {
      const idx = this.buffer?.indexOf("\n") ?? -1;
      if (!this.buffer || idx === -1) break;
      const line = this.buffer.toString("utf8", 0, idx).replace(/\r$/, "");
      this.buffer = this.buffer.subarray(idx + 1);
      if (!line.trim()) continue;
      try {
        const message = JSONRPCMessageSchema.parse(parseJsonPy(line)) as JSONRPCMessage;
        this.onmessage?.(message);
      } catch (error) {
        this.onerror?.(error as Error);
      }
    }
  };

  private readonly onstreamerror = (error: Error): void => {
    this.onerror?.(error);
  };

  async start(): Promise<void> {
    if (this.started) throw new Error("PyStdioServerTransport already started");
    this.started = true;
    this.stdin.on("data", this.ondata);
    this.stdin.on("error", this.onstreamerror);
  }

  async close(): Promise<void> {
    this.stdin.off("data", this.ondata);
    this.stdin.off("error", this.onstreamerror);
    if (this.stdin.listenerCount("data") === 0) this.stdin.pause();
    this.buffer = undefined;
    this.onclose?.();
  }

  send(message: JSONRPCMessage): Promise<void> {
    return new Promise((resolve) => {
      // Serialised like the Python SDK (pydantic model_dump_json): compact, UTF-8, ryu floats.
      if (this.stdout.write(pyJsonDumps(message, { separators: [",", ":"], ensureAscii: false, floatStyle: "ryu" }) + "\n")) resolve();
      else this.stdout.once("drain", resolve);
    });
  }
}
