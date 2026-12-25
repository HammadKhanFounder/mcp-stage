#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { summarizeToolCall } from "./classifier.js";
import { runDemoServer } from "./demo-server.js";
import { commitStagedActions } from "./executor.js";
import { formatDiff, formatLog, formatStatus } from "./format.js";
import { unwrapMcpConfig, wrapMcpConfig } from "./init.js";
import { StageProxy } from "./proxy.js";
import { StageStore } from "./store.js";
import type { ClassifierRules } from "./types.js";
import { seedDemoActions, startUiServer } from "./ui.js";

const THIS_FILE = fileURLToPath(import.meta.url);

function printHelp(): void {
  process.stdout.write(`
mcp-stage: git diff + git commit for AI agent actions

Usage:
  mcp-stage [options] -- <mcp-command> [args...]   Wrap any stdio MCP server
  mcp-stage init <config.json> [--dry-run]         Auto-wrap servers in an MCP config
  mcp-stage unwrap <config.json> [--dry-run]       Restore original MCP config entries
  mcp-stage status                                 List pending staged mutations
  mcp-stage diff [id]                              Show full payload diff
  mcp-stage approve <id>                           Mark an action approved
  mcp-stage unapprove <id>                         Skip an action during commit
  mcp-stage edit <id> --args '<json>'              Edit staged arguments inline
  mcp-stage drop <id> | --all                      Cancel staged action(s)
  mcp-stage commit [id...] [-m "msg"] [--all]      Execute approved action(s)
  mcp-stage log                                    Show commit audit history
  mcp-stage ui [--port 4242]                       Open local Web Review UI
  mcp-stage demo                                   Seed 4 realistic demo actions

Proxy options:
  --label <name>              Custom server label in diff/UI
  --read-tools <a,b,c>        Globs always passed through live
  --write-tools <a,b,c>       Globs always staged
  --auto-approve <a,b,c>      Globs auto-executed without staging
  --stage-all                 Stage every tool call (even reads)
  --home <dir>                Custom state dir (default: ~/.mcp-stage)
  --quiet                     Suppress stderr proxy logs
`);
}

function splitList(value: string | undefined): string[] | undefined {
  if (!value) return undefined;
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseGlobalFlags(argv: string[]): {
  args: string[];
  upstreamCmd: string[];
  home?: string;
  label?: string;
  readTools?: string[];
  writeTools?: string[];
  autoApprove?: string[];
  stageAll: boolean;
  quiet: boolean;
} {
  const dashDash = argv.indexOf("--");
  const head = dashDash === -1 ? argv : argv.slice(0, dashDash);
  const upstreamCmd = dashDash === -1 ? [] : argv.slice(dashDash + 1);

  const rest: string[] = [];
  let home: string | undefined;
  let label: string | undefined;
  let readTools: string[] | undefined;
  let writeTools: string[] | undefined;
  let autoApprove: string[] | undefined;
  let stageAll = false;
  let quiet = false;

  for (let i = 0; i < head.length; i++) {
    const token = head[i];
    if (token === "--home" && i + 1 < head.length) {
      home = head[++i];
    } else if (token === "--label" && i + 1 < head.length) {
      label = head[++i];
    } else if (token === "--read-tools" && i + 1 < head.length) {
      readTools = splitList(head[++i]);
    } else if (token === "--write-tools" && i + 1 < head.length) {
      writeTools = splitList(head[++i]);
    } else if (token === "--auto-approve" && i + 1 < head.length) {
      autoApprove = splitList(head[++i]);
    } else if (token === "--stage-all") {
      stageAll = true;
    } else if (token === "--quiet") {
      quiet = true;
    } else {
      rest.push(token);
    }
  }

  return {
    args: rest,
    upstreamCmd,
    home,
    label,
    readTools,
    writeTools,
    autoApprove,
    stageAll,
    quiet,
  };
}

async function main(): Promise<void> {
  const rawArgv = process.argv.slice(2);
  const parsed = parseGlobalFlags(rawArgv);
  const cmd = parsed.args[0];

  // Internal demo MCP server mode (used by `mcp-stage demo`)
  if (cmd === "__demo-server") {
    runDemoServer();
    return;
  }

  // Proxy mode: `mcp-stage [flags] -- <cmd> [args...]` or `mcp-stage wrap [flags] -- <cmd>`
  if (parsed.upstreamCmd.length > 0 && (!cmd || cmd === "wrap")) {
    const [upstreamCommand, ...upstreamArgs] = parsed.upstreamCmd;
    const store = new StageStore(parsed.home);
    const rules: ClassifierRules = {
      readTools: parsed.readTools,
      writeTools: parsed.writeTools,
      autoApprove: parsed.autoApprove,
      stageAll: parsed.stageAll,
    };
    const proxy = new StageProxy({
      upstream: { command: upstreamCommand, args: upstreamArgs },
      store,
      rules,
      serverLabel: parsed.label,
      silent: parsed.quiet,
    });
    proxy.start();
    return;
  }

  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    printHelp();
    return;
  }

  const store = new StageStore(parsed.home);

  switch (cmd) {
    case "init": {
      const configPath = parsed.args[1];
      if (!configPath) {
        throw new Error("Usage: mcp-stage init <config.json> [--dry-run]");
      }
      const dryRun = parsed.args.includes("--dry-run");
      const res = wrapMcpConfig({ configPath, dryRun });
      process.stdout.write(
        `${dryRun ? "[dry-run] " : ""}Wrapped ${res.wrapped.length} server(s) in ${res.configPath}\n`
      );
      if (res.wrapped.length > 0) process.stdout.write(`  Wrapped: ${res.wrapped.join(", ")}\n`);
      if (res.skipped.length > 0) process.stdout.write(`  Skipped: ${res.skipped.join(", ")}\n`);
      if (res.backupPath) process.stdout.write(`  Backup:  ${res.backupPath}\n`);
      if (dryRun) process.stdout.write(`\n${res.preview}\n`);
      return;
    }

    case "unwrap": {
      const configPath = parsed.args[1];
      if (!configPath) {
        throw new Error("Usage: mcp-stage unwrap <config.json> [--dry-run]");
      }
      const dryRun = parsed.args.includes("--dry-run");
      const res = unwrapMcpConfig({ configPath, dryRun });
      process.stdout.write(
        `${dryRun ? "[dry-run] " : ""}Unwrapped ${res.wrapped.length} server(s) in ${res.configPath}\n`
      );
      if (res.wrapped.length > 0) process.stdout.write(`  Unwrapped: ${res.wrapped.join(", ")}\n`);
      if (res.skipped.length > 0) process.stdout.write(`  Skipped:   ${res.skipped.join(", ")}\n`);
      if (dryRun) process.stdout.write(`\n${res.preview}\n`);
      return;
    }

    case "status": {
      process.stdout.write(`${formatStatus(store.listActions())}\n`);
      return;
    }

    case "diff": {
      const targetId = parsed.args[1];
      const pending = store.listActions("pending");
      const items = targetId
        ? pending.filter((a) => a.id === targetId || a.id.startsWith(targetId))
        : pending;
      process.stdout.write(`${formatDiff(items)}\n`);
      return;
    }

    case "approve": {
      const id = parsed.args[1];
      if (!id) throw new Error("Usage: mcp-stage approve <id>");
      const action = store.setApproved(id, true);
      process.stdout.write(`Approved ${action.id}: ${action.summary}\n`);
      return;
    }

    case "unapprove": {
      const id = parsed.args[1];
      if (!id) throw new Error("Usage: mcp-stage unapprove <id>");
      const action = store.setApproved(id, false);
      process.stdout.write(`Unapproved (will skip) ${action.id}: ${action.summary}\n`);
      return;
    }

    case "edit": {
      const id = parsed.args[1];
      const argsIdx = parsed.args.indexOf("--args");
      if (!id || argsIdx === -1 || argsIdx + 1 >= parsed.args.length) {
        throw new Error("Usage: mcp-stage edit <id> --args '<json-object>'");
      }
      const existing = store.getAction(id);
      if (!existing) throw new Error(`Staged action not found: ${id}`);
      const newArgs = JSON.parse(parsed.args[argsIdx + 1]) as unknown;
      if (!newArgs || typeof newArgs !== "object" || Array.isArray(newArgs)) {
        throw new Error("--args must be a JSON object");
      }
      const obj = newArgs as Record<string, unknown>;
      const updated = store.updateArguments(
        id,
        obj,
        summarizeToolCall(existing.toolName, obj)
      );
      process.stdout.write(`Edited ${updated.id}: ${updated.summary}\n`);
      return;
    }

    case "drop": {
      if (parsed.args.includes("--all")) {
        const count = store.dropAllPending();
        process.stdout.write(`Dropped ${count} pending action(s).\n`);
        return;
      }
      const id = parsed.args[1];
      if (!id) throw new Error("Usage: mcp-stage drop <id> | --all");
      const dropped = store.drop(id);
      process.stdout.write(`Dropped ${dropped.id}: ${dropped.summary}\n`);
      return;
    }

    case "commit": {
      const ids: string[] = [];
      let message: string | undefined;
      let includeUnapproved = false;

      for (let i = 1; i < parsed.args.length; i++) {
        const token = parsed.args[i];
        if ((token === "-m" || token === "--message") && i + 1 < parsed.args.length) {
          message = parsed.args[++i];
        } else if (token === "--all") {
          includeUnapproved = true;
        } else {
          ids.push(token);
        }
      }

      const { commit } = await commitStagedActions({
        store,
        ids,
        includeUnapproved,
        message,
        onProgress: (outcome) => {
          const mark = outcome.status === "committed" ? "✔" : "✖";
          const detail = outcome.error ? `: ${outcome.error}` : "";
          process.stdout.write(
            `${mark} ${outcome.id}  ${outcome.summary}  (${outcome.durationMs}ms)${detail}\n`
          );
        },
      });

      if (!commit) {
        process.stdout.write("Nothing to commit.\n");
        return;
      }

      process.stdout.write(
        `\nCommit ${commit.id}: ${commit.succeeded} succeeded, ${commit.failed} failed (${commit.totalDurationMs}ms).\n`
      );
      if (commit.failed > 0) process.exitCode = 1;
      return;
    }

    case "log": {
      const state = store.read();
      process.stdout.write(`${formatLog(state.commits, state.actions)}\n`);
      return;
    }

    case "demo": {
      const count = seedDemoActions(store, THIS_FILE);
      process.stdout.write(
        `Seeded ${count} demo actions into ${store.statePath}\n\n${formatStatus(store.listActions())}\n`
      );
      return;
    }

    case "ui": {
      const portIdx = parsed.args.indexOf("--port");
      const port =
        portIdx !== -1 && portIdx + 1 < parsed.args.length
          ? Number(parsed.args[portIdx + 1])
          : 4242;
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid port: ${parsed.args[portIdx + 1]}`);
      }
      const { url } = await startUiServer(store, THIS_FILE, port);
      process.stdout.write(
        `mcp-stage Web Review UI running at ${url}\nPress Ctrl+C to stop.\n`
      );
      return;
    }

    default:
      throw new Error(`Unknown command "${cmd}". Run \`mcp-stage --help\` for usage.`);
  }
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
