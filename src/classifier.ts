import type {
  ClassificationResult,
  ClassifierRules,
  McpTool,
  RiskLevel,
} from "./types.js";

/**
 * Simple case-insensitive glob matcher supporting `*` and `?`.
 */
export function matchGlob(pattern: string, value: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  const regex = new RegExp(`^${escaped}$`, "i");
  return regex.test(value);
}

function matchesAny(patterns: string[] | undefined, name: string): boolean {
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((p) => matchGlob(p.trim(), name));
}

const CRITICAL_KEYWORDS = [
  "drop_table",
  "drop_database",
  "truncate",
  "wipe",
  "nuke",
  "destroy",
  "purge",
  "terminate",
  "format",
  "rm_rf",
  "force_push",
  "revoke_all",
];

const HIGH_KEYWORDS = [
  "delete",
  "remove",
  "rm",
  "drop",
  "refund",
  "charge",
  "transfer",
  "pay",
  "payout",
  "send_email",
  "email_send",
  "send_message",
  "post_message",
  "publish",
  "deploy",
  "merge",
  "release",
  "exec",
  "execute",
  "shell",
  "run_command",
  "bash",
  "grant",
  "revoke",
  "chmod",
  "chown",
  "ban",
  "kick",
];

const MEDIUM_KEYWORDS = [
  "create",
  "add",
  "insert",
  "update",
  "edit",
  "modify",
  "patch",
  "put",
  "write",
  "save",
  "set",
  "append",
  "rename",
  "move",
  "copy",
  "close",
  "reopen",
  "assign",
  "comment",
  "reply",
  "invite",
  "upload",
  "commit",
  "push",
  "pr",
  "issue",
  "ticket",
  "cancel",
  "archive",
  "disable",
  "enable",
  "restart",
  "apply",
  "migrate",
];

const READ_PREFIXES = [
  "get_",
  "get-",
  "list_",
  "list-",
  "read_",
  "read-",
  "fetch_",
  "fetch-",
  "search_",
  "search-",
  "find_",
  "find-",
  "lookup_",
  "lookup-",
  "describe_",
  "describe-",
  "inspect_",
  "inspect-",
  "show_",
  "show-",
  "view_",
  "view-",
  "check_",
  "check-",
  "stat_",
  "stat-",
  "status",
  "ping",
  "health",
  "info",
  "whoami",
  "help",
  "version",
  "diff",
  "preview",
  "count",
  "exists",
  "resolve",
];

const SQL_TOOL_NAMES = [
  "sql",
  "query",
  "execute_sql",
  "run_sql",
  "run_query",
  "db_query",
  "postgres",
  "mysql",
  "sqlite",
];

const SQL_CRITICAL_RE = /\b(DROP\s+(TABLE|DATABASE|SCHEMA|INDEX|VIEW)\b|TRUNCATE\s+TABLE\b|ALTER\s+TABLE\s+[\s\S]*\s+DROP\b|DELETE\s+FROM\s+\w+\s*(?:;|$))/i;
const SQL_WRITE_RE = /^\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|MERGE|REPLACE|VACUUM|COPY)\b/i;
const SQL_READ_RE = /^\s*(SELECT|EXPLAIN|SHOW|DESCRIBE|DESC|PRAGMA|WITH\b[\s\S]*\bSELECT)\b/i;

function extractSqlString(args: Record<string, unknown>): string | null {
  for (const key of ["sql", "query", "statement", "command"]) {
    const val = args[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function classifySql(
  sql: string
): { isWrite: boolean; risk: RiskLevel; reason: string } | null {
  // Strip leading SQL comments
  const cleaned = sql
    .replace(/^\s*(--[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*/g, "")
    .trim();
  if (!cleaned) return null;

  // Check multi-statement SQL carefully: any write statement makes the whole batch a write
  const statements = cleaned
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (SQL_CRITICAL_RE.test(cleaned)) {
    return {
      isWrite: true,
      risk: "CRITICAL",
      reason: "Destructive SQL statement detected (DROP / TRUNCATE / unbounded DELETE)",
    };
  }

  for (const stmt of statements) {
    if (SQL_WRITE_RE.test(stmt)) {
      const verb = stmt.match(SQL_WRITE_RE)?.[1]?.toUpperCase() ?? "WRITE";
      const risk: RiskLevel =
        verb === "DELETE" || verb === "ALTER" || verb === "GRANT" || verb === "REVOKE"
          ? "HIGH"
          : "MEDIUM";
      return {
        isWrite: true,
        risk,
        reason: `Mutating SQL statement (${verb})`,
      };
    }
  }

  if (statements.every((stmt) => SQL_READ_RE.test(stmt))) {
    return {
      isWrite: false,
      risk: "LOW",
      reason: "Read-only SQL query",
    };
  }

  return null;
}

function scoreNameRisk(lowerName: string): { risk: RiskLevel; matchedKeyword?: string } {
  for (const kw of CRITICAL_KEYWORDS) {
    if (lowerName.includes(kw)) return { risk: "CRITICAL", matchedKeyword: kw };
  }
  for (const kw of HIGH_KEYWORDS) {
    const re = new RegExp(`(^|[_\\-.])${kw}([_\\-.]|$)`, "i");
    if (re.test(lowerName) || lowerName === kw || lowerName.includes(kw)) {
      return { risk: "HIGH", matchedKeyword: kw };
    }
  }
  for (const kw of MEDIUM_KEYWORDS) {
    const re = new RegExp(`(^|[_\\-.])${kw}([_\\-.]|$)`, "i");
    if (re.test(lowerName) || lowerName === kw) {
      return { risk: "MEDIUM", matchedKeyword: kw };
    }
  }
  return { risk: "LOW" };
}

export function classifyToolCall(
  toolName: string,
  args: Record<string, unknown>,
  toolMeta: McpTool | undefined,
  rules: ClassifierRules = {}
): ClassificationResult {
  // 1. Explicit user rules always take highest priority
  if (matchesAny(rules.autoApprove, toolName)) {
    return {
      action: "passthrough",
      risk: "LOW",
      reason: `Matched auto-approve rule`,
    };
  }

  if (matchesAny(rules.writeTools, toolName)) {
    const scored = scoreNameRisk(toolName.toLowerCase());
    return {
      action: "stage",
      risk: scored.risk === "LOW" ? "MEDIUM" : scored.risk,
      reason: `Matched write-tools rule`,
    };
  }

  if (matchesAny(rules.readTools, toolName)) {
    return {
      action: "passthrough",
      risk: "LOW",
      reason: `Matched read-tools rule`,
    };
  }

  if (rules.stageAll) {
    const scored = scoreNameRisk(toolName.toLowerCase());
    return {
      action: "stage",
      risk: scored.risk,
      reason: `stage-all mode enabled`,
    };
  }

  const lowerName = toolName.toLowerCase();

  // 2. Inspect SQL payloads when the tool looks like a database query runner
  if (SQL_TOOL_NAMES.some((kw) => lowerName.includes(kw))) {
    const sql = extractSqlString(args);
    if (sql) {
      const sqlResult = classifySql(sql);
      if (sqlResult) {
        return {
          action: sqlResult.isWrite ? "stage" : "passthrough",
          risk: sqlResult.risk,
          reason: sqlResult.reason,
        };
      }
    }
  }

  // 3. Respect MCP spec annotations when provided
  if (toolMeta?.annotations) {
    if (toolMeta.annotations.destructiveHint === true) {
      return {
        action: "stage",
        risk: "HIGH",
        reason: `MCP annotation: destructiveHint=true`,
      };
    }
    if (toolMeta.annotations.readOnlyHint === true) {
      return {
        action: "passthrough",
        risk: "LOW",
        reason: `MCP annotation: readOnlyHint=true`,
      };
    }
  }

  // 4. Heuristic risk/write verb detection on tool name
  const scored = scoreNameRisk(lowerName);
  if (scored.matchedKeyword) {
    return {
      action: "stage",
      risk: scored.risk,
      reason: `Tool name contains mutating verb "${scored.matchedKeyword}"`,
    };
  }

  // 5. Read-only prefix check
  if (
    READ_PREFIXES.some(
      (prefix) => lowerName === prefix || lowerName.startsWith(prefix)
    )
  ) {
    return {
      action: "passthrough",
      risk: "LOW",
      reason: `Tool name matches read-only pattern`,
    };
  }

  // 6. Default safe posture for unknown tools: pass through with LOW note?
  // Wait: staging unknown mutating tools is safer than silently executing unknown side effects!
  return {
    action: "stage",
    risk: "MEDIUM",
    reason: `Unknown tool classification (staged by default; add to --read-tools to pass through)`,
  };
}

/**
 * Generates a short human-readable summary of a tool call for diffs and UI headers.
 */
export function summarizeToolCall(
  toolName: string,
  args: Record<string, unknown>
): string {
  const keys = Object.keys(args);
  if (keys.length === 0) return `${toolName}()`;

  const priorityKeys = [
    "title",
    "channel",
    "to",
    "recipient",
    "path",
    "file",
    "repo",
    "repository",
    "issue_id",
    "issueNumber",
    "id",
    "sql",
    "query",
    "subject",
    "message",
    "text",
    "name",
    "branch",
    "amount",
  ];

  const picked: string[] = [];
  for (const key of priorityKeys) {
    if (key in args && picked.length < 2) {
      picked.push(`${key}=${formatCompactValue(args[key])}`);
    }
  }

  if (picked.length === 0) {
    for (const key of keys.slice(0, 2)) {
      picked.push(`${key}=${formatCompactValue(args[key])}`);
    }
  }

  return `${toolName}(${picked.join(", ")})`;
}

function formatCompactValue(value: unknown): string {
  if (typeof value === "string") {
    const oneLine = value.replace(/\s+/g, " ").trim();
    const clipped = oneLine.length > 42 ? `${oneLine.slice(0, 39)}...` : oneLine;
    return JSON.stringify(clipped);
  }
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.length} items]`;
  return "{...}";
}
