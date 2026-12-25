import { StageStore } from "./store.js";
import type { CommitRecord, StagedAction, UpstreamSpec } from "./types.js";
import { UpstreamClient } from "./upstream.js";

export interface CommitOutcome {
  id: string;
  toolName: string;
  summary: string;
  status: "committed" | "failed";
  durationMs: number;
  result?: unknown;
  error?: string;
}

export interface CommitOptions {
  store: StageStore;
  ids?: string[];
  includeUnapproved?: boolean;
  message?: string;
  onProgress?: (outcome: CommitOutcome) => void;
}

function upstreamKey(spec: UpstreamSpec): string {
  return JSON.stringify({
    command: spec.command,
    args: spec.args,
    cwd: spec.cwd ?? "",
  });
}

function extractResultError(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const r = result as { isError?: boolean; content?: Array<{ type?: string; text?: string }> };
  if (r.isError === true) {
    const text = Array.isArray(r.content)
      ? r.content
          .map((c) => (typeof c.text === "string" ? c.text : ""))
          .filter(Boolean)
          .join("\n")
      : "";
    return text || "Tool returned isError=true";
  }
  return null;
}

export async function commitStagedActions(
  options: CommitOptions
): Promise<{ commit: CommitRecord | null; outcomes: CommitOutcome[] }> {
  const pending = options.store.listActions("pending");

  let targets: StagedAction[];
  if (options.ids && options.ids.length > 0) {
    targets = pending.filter((a) =>
      options.ids!.some((id) => a.id === id || a.id.startsWith(id))
    );
  } else if (options.includeUnapproved) {
    targets = pending;
  } else {
    targets = pending.filter((a) => a.approved);
  }

  if (targets.length === 0) {
    return { commit: null, outcomes: [] };
  }

  const clients = new Map<string, UpstreamClient>();
  const outcomes: CommitOutcome[] = [];

  try {
    for (const action of targets) {
      const start = Date.now();
      const key = upstreamKey(action.upstream);

      try {
        let client = clients.get(key);
        if (!client) {
          client = new UpstreamClient(action.upstream, undefined, false);
          client.start();
          await client.initialize({ name: "mcp-stage-committer", version: "0.1.0" });
          clients.set(key, client);
        }

        const resp = await client.request("tools/call", {
          name: action.toolName,
          arguments: action.arguments,
        });

        const durationMs = Date.now() - start;

        if (resp.error) {
          const outcome: CommitOutcome = {
            id: action.id,
            toolName: action.toolName,
            summary: action.summary,
            status: "failed",
            durationMs,
            error: resp.error.message,
          };
          outcomes.push(outcome);
          options.onProgress?.(outcome);
          continue;
        }

        const toolErr = extractResultError(resp.result);
        if (toolErr) {
          const outcome: CommitOutcome = {
            id: action.id,
            toolName: action.toolName,
            summary: action.summary,
            status: "failed",
            durationMs,
            result: resp.result,
            error: toolErr,
          };
          outcomes.push(outcome);
          options.onProgress?.(outcome);
          continue;
        }

        const outcome: CommitOutcome = {
          id: action.id,
          toolName: action.toolName,
          summary: action.summary,
          status: "committed",
          durationMs,
          result: resp.result,
        };
        outcomes.push(outcome);
        options.onProgress?.(outcome);
      } catch (err) {
        const durationMs = Date.now() - start;
        const outcome: CommitOutcome = {
          id: action.id,
          toolName: action.toolName,
          summary: action.summary,
          status: "failed",
          durationMs,
          error: err instanceof Error ? err.message : String(err),
        };
        outcomes.push(outcome);
        options.onProgress?.(outcome);
      }
    }
  } finally {
    for (const client of clients.values()) {
      client.close();
    }
  }

  const commit = options.store.recordCommit(outcomes, options.message);
  return { commit, outcomes };
}
