import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import type { JsonRpcMessage, JsonRpcRequest, JsonRpcResponse } from "./types.js";

export type MessageHandler = (message: JsonRpcMessage) => void;
export type ErrorHandler = (error: Error, rawLine?: string) => void;

/**
 * Reads newline-delimited JSON-RPC 2.0 messages safely from a stdio Readable stream.
 * Handles chunk boundaries, CRLF line endings, and multi-byte UTF-8 sequences.
 */
export class JsonRpcReader {
  private readonly decoder = new StringDecoder("utf8");
  private buffer = "";
  private closed = false;

  constructor(
    stream: Readable,
    private readonly onMessage: MessageHandler,
    private readonly onError?: ErrorHandler,
    private readonly onClose?: () => void
  ) {
    stream.on("data", (chunk: Buffer | string) => {
      if (this.closed) return;
      const text = typeof chunk === "string" ? chunk : this.decoder.write(chunk);
      this.buffer += text;
      this.flushLines();
    });

    stream.on("end", () => {
      if (this.closed) return;
      this.buffer += this.decoder.end();
      this.flushLines(true);
      this.closed = true;
      this.onClose?.();
    });

    stream.on("error", (err: Error) => {
      this.onError?.(err);
    });
  }

  private flushLines(isEnd = false): void {
    let newlineIndex = this.buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = this.buffer.slice(0, newlineIndex).replace(/\r$/, "").trim();
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.length > 0) {
        this.parseLine(line);
      }
      newlineIndex = this.buffer.indexOf("\n");
    }

    if (isEnd) {
      const remaining = this.buffer.replace(/\r$/, "").trim();
      this.buffer = "";
      if (remaining.length > 0) {
        this.parseLine(remaining);
      }
    }
  }

  private parseLine(line: string): void {
    try {
      const parsed = JSON.parse(line) as JsonRpcMessage;
      if (parsed && typeof parsed === "object") {
        this.onMessage(parsed);
      }
    } catch (err) {
      this.onError?.(
        err instanceof Error ? err : new Error(String(err)),
        line
      );
    }
  }
}

export function writeJsonRpc(stream: Writable, message: JsonRpcMessage): void {
  if (stream.destroyed || !stream.writable) return;
  stream.write(`${JSON.stringify(message)}\n`, "utf8");
}

export function isJsonRpcResponse(msg: JsonRpcMessage): msg is JsonRpcResponse {
  return !("method" in msg) && ("result" in msg || "error" in msg);
}

export function isJsonRpcRequest(msg: JsonRpcMessage): msg is JsonRpcRequest {
  return "method" in msg && typeof msg.method === "string";
}

export function makeErrorResponse(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown
): JsonRpcResponse {
  const err: JsonRpcResponse["error"] = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: "2.0", id, error: err };
}

export function makeResultResponse(
  id: string | number | null,
  result: unknown
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}
