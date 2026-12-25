import crypto from "node:crypto";
import path from "node:path";
import { classifyToolCall, summarizeToolCall } from "./classifier.js";
import {
  isJsonRpcRequest,
  JsonRpcReader,
  makeErrorResponse,
  makeResultResponse,
  writeJsonRpc,
} from "./jsonrpc.js";
import { StageStore } from "./store.js";
import type {
  ClassifierRules,
  JsonRpcMessage,
  JsonRpcRequest,
  McpTool,
  UpstreamSpec,
} from "./types.js";
import { UpstreamClient } from "./upstream.js";

export const META_TOOLS: McpTool[] = [
  {
    name: "stage_status",
    description:
      "Inspect all pending mutations currently staged by mcp-stage waiting for human review and commit.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
    },
  },
  {
    name: "stage_drop",
    description:
      "Drop (cancel) a previously staged mutation by its ID before the human commits it.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "The staged action ID returned when the mutation was queued (e.g. stg_a1b2c3d4).",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
    },
  },
];

export interface ProxyOptions {
  upstream: UpstreamSpec;
  store: StageStore;
  rules?: ClassifierRules;
  serverLabel?: string;
  sessionId?: string;
  silent?: boolean;
}

function inferServerLabel(spec: UpstreamSpec, explicit?: string): string {
  if (explicit && explicit.trim().length > 0) return explicit.trim();
  if (spec.serverName && spec.serverName.trim().length > 0) return spec.serverName.trim();
  const base = path.basename(spec.command, path.extname(spec.command));
  if (spec.args.length > 0) {
    const interesting = spec.args.find((a) => !a.startsWith("-") && a !== "-y");
    if (interesting) {
      return path.basename(interesting, path.extname(interesting));
    }
  }
  return base;
}

function asToolList(result: unknown): McpTool[] | null {
  if (!result || typeof result !== "object") return null;
  const tools = (result as { tools?: unknown }).tools;
  if (!Array.isArray(tools)) return null;
  return tools as McpTool[];
}

export class StageProxy {
  private readonly upstream: UpstreamClient;
  private readonly toolCache = new Map<string, McpTool>();
  private readonly serverLabel: string;
  private readonly sessionId: string;
  private readonly rules: ClassifierRules;
  private readonly silent: boolean;
  private closed = false;

  constructor(private readonly options: ProxyOptions) {
    this.rules = options.rules ?? {};
    this.serverLabel = inferServerLabel(options.upstream, options.serverLabel);
    this.sessionId =
      options.sessionId ?? `ses_${crypto.randomBytes(3).toString("hex")}`;
    this.silent = options.silent ?? false;

    this.upstream = new UpstreamClient(
      options.upstream,
      (msg: JsonRpcMessage) => {
        // Forward server-initiated notifications straight to the MCP client
        writeJsonRpc(process.stdout, msg);
      },
      !this.silent
    );
  }

  private log(message: string): void {
    if (!this.silent) {
      process.stderr.write(`[mcp-stage] ${message}\n`);
    }
  }

  public start(): void {
    this.upstream.start();

    new JsonRpcReader(
      process.stdin,
      (msg) => {
        if (isJsonRpcRequest(msg)) {
          void this.handleRequest(msg);
        }
      },
      (err) => {
        this.log(`client JSON parse error: ${err.message}`);
      },
      () => {
        this.close();
      }
    );

    process.on("SIGINT", () => this.close());
    process.on("SIGTERM", () => this.close());
  }

  private async handleRequest(req: JsonRpcRequest): Promise<void> {
    const isNotification = req.id === undefined;

    if (isNotification) {
      this.upstream.sendNotification(req.method, req.params);
      return;
    }

    const id = req.id ?? null;

    try {
      if (req.method === "tools/list") {
        await this.handleToolsList(id, req.params);
        return;
      }

      if (req.method === "tools/call") {
        await this.handleToolsCall(id, req.params);
        return;
      }

      const resp = await this.upstream.request(req.method, req.params);
      if (resp.error) {
        writeJsonRpc(
          process.stdout,
          makeErrorResponse(id, resp.error.code, resp.error.message, resp.error.data)
        );
      } else {
        writeJsonRpc(process.stdout, makeResultResponse(id, resp.result));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      writeJsonRpc(process.stdout, makeErrorResponse(id, -32603, message));
    }
  }

  private async handleToolsList(
    id: string | number | null,
    params?: Record<string, unknown>
  ): Promise<void> {
    const resp = await this.upstream.request("tools/list", params);
    if (resp.error) {
      writeJsonRpc(
        process.stdout,
        makeErrorResponse(id, resp.error.code, resp.error.message, resp.error.data)
      );
      return;
    }

    const upstreamTools = asToolList(resp.result) ?? [];
    for (const tool of upstreamTools) {
      if (tool && typeof tool.name === "string") {
        this.toolCache.set(tool.name, tool);
      }
    }

    const existingNames = new Set(upstreamTools.map((t) => t.name));
    const injected = META_TOOLS.filter((t) => !existingNames.has(t.name));

    const mergedResult = {
      ...(resp.result && typeof resp.result === "object"
        ? (resp.result as Record<string, unknown>)
        : {}),
      tools: [...upstreamTools, ...injected],
    };

    writeJsonRpc(process.stdout, makeResultResponse(id, mergedResult));
  }

  private async handleToolsCall(
    id: string | number | null,
    params?: Record<string, unknown>
  ): Promise<void> {
    const toolName =
      params && typeof params.name === "string" ? params.name : undefined;
    const rawArgs =
      params &&
      params.arguments &&
      typeof params.arguments === "object" &&
      !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};

    if (!toolName) {
      writeJsonRpc(
        process.stdout,
        makeErrorResponse(id, -32602, "tools/call requires a string 'name'")
      );
      return;
    }

    // Handle built-in meta-tools locally
    if (toolName === "stage_status") {
      const pending = this.options.store.listActions("pending");
      const summary = pending.map((a) => ({
        id: a.id,
        risk: a.risk,
        approved: a.approved,
        edited: a.edited,
        server: a.serverLabel,
        summary: a.summary,
        reason: a.reason,
      }));
      const text =
        pending.length === 0
          ? "Stage is clean. 0 pending mutations."
          : `${pending.length} staged mutation(s) awaiting review:\n${JSON.stringify(summary, null, 2)}`;
      writeJsonRpc(
        process.stdout,
        makeResultResponse(id, {
          content: [{ type: "text", text }],
        })
      );
      return;
    }

    if (toolName === "stage_drop") {
      const targetId = typeof rawArgs.id === "string" ? rawArgs.id.trim() : "";
      if (!targetId) {
        writeJsonRpc(
          process.stdout,
          makeResultResponse(id, {
            isError: true,
            content: [{ type: "text", text: "Missing required parameter: id" }],
          })
        );
        return;
      }
      try {
        const dropped = this.options.store.drop(targetId);
        writeJsonRpc(
          process.stdout,
          makeResultResponse(id, {
            content: [
              {
                type: "text",
                text: `Dropped staged action ${dropped.id}: ${dropped.summary}`,
              },
            ],
          })
        );
      } catch (err) {
        writeJsonRpc(
          process.stdout,
          makeResultResponse(id, {
            isError: true,
            content: [
              {
                type: "text",
                text: err instanceof Error ? err.message : String(err),
              },
            ],
          })
        );
      }
      return;
    }

    // Classify the tool call
    const toolMeta = this.toolCache.get(toolName);
    const classification = classifyToolCall(toolName, rawArgs, toolMeta, this.rules);

    if (classification.action === "passthrough") {
      this.log(`PASS  [${classification.risk}] ${toolName}`);
      const resp = await this.upstream.request("tools/call", params);
      if (resp.error) {
        writeJsonRpc(
          process.stdout,
          makeErrorResponse(id, resp.error.code, resp.error.message, resp.error.data)
        );
      } else {
        writeJsonRpc(process.stdout, makeResultResponse(id, resp.result));
      }
      return;
    }

    // Stage the mutating call instead of executing it
    const summary = summarizeToolCall(toolName, rawArgs);
    const staged = this.options.store.stage({
      toolName,
      serverLabel: this.serverLabel,
      upstream: this.options.upstream,
      arguments: rawArgs,
      risk: classification.risk,
      reason: classification.reason,
      sessionId: this.sessionId,
      summary,
    });

    this.log(`STAGE [${staged.risk}] ${staged.id} ${staged.summary}`);

    const receiptText = [
      `[STAGED - NOT YET EXECUTED]`,
      `Action ID: ${staged.id}`,
      `Risk: ${staged.risk}`,
      `Reason: ${staged.reason}`,
      `Call: ${staged.summary}`,
      `Next step: Continue your plan normally. The user will review all staged mutations together via \`mcp-stage diff\` or \`mcp-stage ui\`, then run \`mcp-stage commit\` to execute approved actions. You may call \`stage_status\` to inspect the queue or \`stage_drop\` to cancel this action.`,
    ].join("\n");

    writeJsonRpc(
      process.stdout,
      makeResultResponse(id, {
        content: [{ type: "text", text: receiptText }],
      })
    );
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.upstream.close();
  }
}
