import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import {
  isJsonRpcResponse,
  JsonRpcReader,
  writeJsonRpc,
} from "./jsonrpc.js";
import type { JsonRpcMessage, JsonRpcResponse, UpstreamSpec } from "./types.js";

interface PendingCall {
  resolve: (resp: JsonRpcResponse) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const WIN_CMD_SHIMS = new Set(["npm", "npx", "pnpm", "pnpx", "yarn", "uvx", "mcp"]);

function resolveSpawnCommand(
  command: string,
  args: string[]
): { file: string; args: string[]; shell: boolean } {
  if (process.platform === "win32") {
    const lower = command.toLowerCase();
    // If bare shim name on Windows (e.g. "npx"), map to .cmd and quote via shell safely
    if (WIN_CMD_SHIMS.has(lower) && !lower.endsWith(".cmd") && !lower.endsWith(".exe")) {
      return { file: `${command}.cmd`, args, shell: true };
    }
    if (lower.endsWith(".cmd") || lower.endsWith(".bat")) {
      return { file: command, args, shell: true };
    }
  }
  return { file: command, args, shell: false };
}

export class UpstreamClient {
  private child: ChildProcessByStdio<Writable, Readable, Readable> | null = null;
  private nextId = 1;
  private readonly pending = new Map<string, PendingCall>();
  private closed = false;
  private exitError: Error | null = null;

  constructor(
    public readonly spec: UpstreamSpec,
    private readonly onNotification?: (msg: JsonRpcMessage) => void,
    private readonly logStderr = true
  ) {}

  public start(): void {
    if (this.child) return;

    const resolved = resolveSpawnCommand(this.spec.command, this.spec.args);
    const child = spawn(resolved.file, resolved.args, {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: this.spec.cwd || process.cwd(),
      env: process.env,
      shell: resolved.shell,
      windowsHide: true,
    });

    this.child = child;

    new JsonRpcReader(
      child.stdout,
      (msg) => {
        if (isJsonRpcResponse(msg) && msg.id !== null && msg.id !== undefined) {
          const key = String(msg.id);
          const entry = this.pending.get(key);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(key);
            entry.resolve(msg);
            return;
          }
        }
        this.onNotification?.(msg);
      },
      (err) => {
        if (this.logStderr) {
          process.stderr.write(`[mcp-stage] upstream JSON parse warning: ${err.message}\n`);
        }
      }
    );

    child.stderr.on("data", (chunk: Buffer) => {
      if (this.logStderr) {
        process.stderr.write(chunk);
      }
    });

    child.on("error", (err) => {
      this.exitError = err;
      this.rejectAll(new Error(`Upstream "${this.spec.command}" error: ${err.message}`));
    });

    child.on("exit", (code, signal) => {
      if (!this.closed) {
        const msg = `Upstream "${this.spec.command}" exited unexpectedly (code=${code}, signal=${signal})`;
        this.exitError = new Error(msg);
        this.rejectAll(this.exitError);
      }
    });
  }

  private rejectAll(err: Error): void {
    for (const [key, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(key);
    }
  }

  public sendNotification(method: string, params?: Record<string, unknown>): void {
    if (!this.child || this.closed || !this.child.stdin.writable) return;
    writeJsonRpc(this.child.stdin, {
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    });
  }

  public request(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 30000
  ): Promise<JsonRpcResponse> {
    if (!this.child) this.start();
    if (this.exitError) return Promise.reject(this.exitError);
    if (!this.child || !this.child.stdin.writable) {
      return Promise.reject(new Error(`Upstream "${this.spec.command}" stdin is not writable`));
    }

    const id = this.nextId++;
    const key = String(id);

    return new Promise<JsonRpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(key);
        reject(new Error(`Upstream request "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(key, { resolve, reject, timer });

      writeJsonRpc(this.child!.stdin, {
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      });
    });
  }

  public async initialize(clientInfo?: { name: string; version: string }): Promise<JsonRpcResponse> {
    const resp = await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: clientInfo ?? { name: "mcp-stage", version: "0.1.0" },
    });
    this.sendNotification("notifications/initialized");
    return resp;
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectAll(new Error("Upstream client closed"));
    if (this.child && !this.child.killed) {
      try {
        this.child.stdin.end();
      } catch {
        // ignore
      }
      try {
        this.child.kill();
      } catch {
        // ignore
      }
    }
    this.child = null;
  }
}
