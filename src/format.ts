import type { CommitRecord, RiskLevel, StagedAction } from "./types.js";

const useColor =
  !process.env.NO_COLOR &&
  Boolean(process.stdout.isTTY || process.env.FORCE_COLOR);

const c = {
  reset: (s: string) => (useColor ? `\x1b[0m${s}\x1b[0m` : s),
  bold: (s: string) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
  red: (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  green: (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  yellow: (s: string) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  blue: (s: string) => (useColor ? `\x1b[34m${s}\x1b[0m` : s),
  magenta: (s: string) => (useColor ? `\x1b[35m${s}\x1b[0m` : s),
  cyan: (s: string) => (useColor ? `\x1b[36m${s}\x1b[0m` : s),
  bgRed: (s: string) => (useColor ? `\x1b[41;97m${s}\x1b[0m` : s),
};

export function riskBadge(risk: RiskLevel): string {
  switch (risk) {
    case "CRITICAL":
      return c.bgRed(" CRITICAL ");
    case "HIGH":
      return c.red("[HIGH]");
    case "MEDIUM":
      return c.yellow("[MEDIUM]");
    case "LOW":
      return c.green("[LOW]");
  }
}

export function formatStatus(actions: StagedAction[]): string {
  const pending = actions.filter((a) => a.status === "pending");
  if (pending.length === 0) {
    return `${c.green("Stage clean.")} 0 pending mutations.`;
  }

  const lines: string[] = [];
  const approvedCount = pending.filter((a) => a.approved).length;
  lines.push(
    `${c.bold("Staged mutations")} (${pending.length} pending, ${approvedCount} approved)`
  );
  lines.push(c.dim("Run `mcp-stage diff` to inspect, `mcp-stage ui` to review, or `mcp-stage commit` to execute.\n"));

  for (const a of pending) {
    const check = a.approved ? c.green("✔") : c.dim("○");
    const edited = a.edited ? c.cyan(" (edited)") : "";
    lines.push(
      `  ${check} ${c.bold(a.id)}  ${riskBadge(a.risk)}  ${c.cyan(a.serverLabel)}  ${a.summary}${edited}`
    );
  }

  return lines.join("\n");
}

export function formatDiff(actions: StagedAction[]): string {
  if (actions.length === 0) {
    return `${c.green("Nothing staged.")} Zero pending mutations to diff.`;
  }

  const lines: string[] = [];
  for (const a of actions) {
    const statusLabel = a.approved
      ? c.green("APPROVED")
      : c.yellow("SKIPPED (unapproved)");
    const editedLabel = a.edited ? c.cyan(" [EDITED]") : "";

    lines.push(
      c.dim("──────────────────────────────────────────────────────────────────")
    );
    lines.push(
      `${c.bold(a.id)}  ${riskBadge(a.risk)}  ${statusLabel}${editedLabel}`
    );
    lines.push(`${c.dim("Server:")}  ${c.cyan(a.serverLabel)}  (${a.upstream.command} ${a.upstream.args.join(" ")})`);
    lines.push(`${c.dim("Tool:")}    ${c.bold(a.toolName)}`);
    lines.push(`${c.dim("Reason:")}  ${a.reason}`);
    lines.push(`${c.dim("Time:")}    ${a.createdAt}`);
    lines.push(`${c.dim("Payload:")}`);

    const formattedArgs = JSON.stringify(a.arguments, null, 2);
    for (const line of formattedArgs.split("\n")) {
      lines.push(`  ${c.green("+")} ${line}`);
    }

    if (a.edited) {
      lines.push(`${c.dim("Original payload (before edit):")}`);
      const origArgs = JSON.stringify(a.originalArguments, null, 2);
      for (const line of origArgs.split("\n")) {
        lines.push(`  ${c.red("-")} ${c.dim(line)}`);
      }
    }
    lines.push("");
  }

  lines.push(
    c.dim("──────────────────────────────────────────────────────────────────")
  );
  lines.push(
    `${c.bold("Actions:")} \`mcp-stage commit\` • \`mcp-stage drop <id>\` • \`mcp-stage edit <id> --args '{...}'\` • \`mcp-stage ui\``
  );

  return lines.join("\n");
}

export function formatLog(commits: CommitRecord[], actions: StagedAction[]): string {
  if (commits.length === 0) {
    return `${c.dim("No commits yet.")} Stage actions via proxy and run \`mcp-stage commit\`.`;
  }

  const byId = new Map(actions.map((a) => [a.id, a]));
  const lines: string[] = [];
  const reversed = [...commits].reverse();

  for (const commit of reversed) {
    const status =
      commit.failed === 0
        ? c.green(`${commit.succeeded} committed`)
        : `${c.green(`${commit.succeeded} committed`)}, ${c.red(`${commit.failed} failed`)}`;
    lines.push(
      `${c.yellow("commit")} ${c.bold(commit.id)}  (${status}, ${commit.totalDurationMs}ms)`
    );
    lines.push(`${c.dim("Date:")}   ${commit.committedAt}`);
    if (commit.message) {
      lines.push(`  ${commit.message}`);
    }
    for (const id of commit.actionIds) {
      const a = byId.get(id);
      if (!a) continue;
      const icon = a.status === "committed" ? c.green("✔") : c.red("✖");
      lines.push(`  ${icon} ${a.id}  ${a.summary}${a.error ? c.red(`: ${a.error}`) : ""}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
