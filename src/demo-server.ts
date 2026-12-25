import {
  isJsonRpcRequest,
  JsonRpcReader,
  makeErrorResponse,
  makeResultResponse,
  writeJsonRpc,
} from "./jsonrpc.js";
import type { JsonRpcRequest, McpTool } from "./types.js";

const DEMO_TOOLS: McpTool[] = [
  {
    name: "list_issues",
    description: "List open GitHub issues for a repository.",
    inputSchema: {
      type: "object",
      properties: { repo: { type: "string" } },
      required: ["repo"],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: "get_release_notes",
    description: "Read draft release notes for a version tag.",
    inputSchema: {
      type: "object",
      properties: { version: { type: "string" } },
      required: ["version"],
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: "create_pr",
    description: "Open a GitHub pull request.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string" },
        title: { type: "string" },
        branch: { type: "string" },
        base: { type: "string" },
        body: { type: "string" },
      },
      required: ["repo", "title", "branch"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "close_issue",
    description: "Close a GitHub or Linear issue.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string" },
        issue_id: { type: "number" },
        reason: { type: "string" },
      },
      required: ["repo", "issue_id"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "post_message",
    description: "Post a message to a Slack channel.",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        text: { type: "string" },
      },
      required: ["channel", "text"],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: "send_email",
    description: "Send an email to one or more recipients.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
      },
      required: ["to", "subject", "body"],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: "run_sql",
    description: "Execute a SQL query against the Postgres database.",
    inputSchema: {
      type: "object",
      properties: {
        sql: { type: "string" },
      },
      required: ["sql"],
    },
  },
];

function handleToolCall(
  name: string,
  args: Record<string, unknown>
): { content: Array<{ type: string; text: string }>; isError?: boolean } {
  switch (name) {
    case "list_issues":
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                repo: args.repo ?? "acme/web",
                issues: [
                  { id: 142, title: "Refactor auth middleware", state: "open" },
                  { id: 158, title: "Fix flaky CI snapshot", state: "open" },
                ],
              },
              null,
              2
            ),
          },
        ],
      };

    case "get_release_notes":
      return {
        content: [
          {
            type: "text",
            text: `Release ${args.version ?? "v2.4.0"}: Added streaming diffs, faster indexing, and bug fixes.`,
          },
        ],
      };

    case "create_pr":
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              pr_number: 891,
              url: `https://github.com/${args.repo ?? "acme/web"}/pull/891`,
              title: args.title,
            }),
          },
        ],
      };

    case "close_issue":
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              issue_id: args.issue_id,
              state: "closed",
              reason: args.reason ?? "completed",
            }),
          },
        ],
      };

    case "post_message":
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              channel: args.channel,
              ts: `${Date.now() / 1000}`,
              delivered: true,
            }),
          },
        ],
      };

    case "send_email":
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              to: args.to,
              subject: args.subject,
              message_id: `msg_${Math.random().toString(36).slice(2, 10)}`,
            }),
          },
        ],
      };

    case "run_sql": {
      const sql = typeof args.sql === "string" ? args.sql : "";
      if (/^\s*SELECT/i.test(sql)) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                rows: [{ stale_sessions: 1248, oldest_days: 92 }],
              }),
            },
          ],
        };
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              executed: sql,
              rows_affected: /DELETE/i.test(sql) ? 1248 : 1,
            }),
          },
        ],
      };
    }

    default:
      return {
        isError: true,
        content: [{ type: "text", text: `Unknown demo tool: ${name}` }],
      };
  }
}

export function runDemoServer(): void {
  new JsonRpcReader(process.stdin, (msg) => {
    if (!isJsonRpcRequest(msg)) return;
    const req = msg as JsonRpcRequest;
    if (req.id === undefined) return; // notification

    if (req.method === "initialize") {
      writeJsonRpc(
        process.stdout,
        makeResultResponse(req.id, {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "mcp-stage-demo", version: "0.1.0" },
        })
      );
      return;
    }

    if (req.method === "ping") {
      writeJsonRpc(process.stdout, makeResultResponse(req.id, {}));
      return;
    }

    if (req.method === "tools/list") {
      writeJsonRpc(
        process.stdout,
        makeResultResponse(req.id, { tools: DEMO_TOOLS })
      );
      return;
    }

    if (req.method === "tools/call") {
      const name = typeof req.params?.name === "string" ? req.params.name : "";
      const args =
        req.params?.arguments &&
        typeof req.params.arguments === "object" &&
        !Array.isArray(req.params.arguments)
          ? (req.params.arguments as Record<string, unknown>)
          : {};
      writeJsonRpc(
        process.stdout,
        makeResultResponse(req.id, handleToolCall(name, args))
      );
      return;
    }

    writeJsonRpc(
      process.stdout,
      makeErrorResponse(req.id, -32601, `Method not found: ${req.method}`)
    );
  });
}
