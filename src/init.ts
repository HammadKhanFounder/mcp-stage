import fs from "node:fs";
import path from "node:path";

export interface McpServerEntry {
  command?: string | string[];
  args?: string[];
  type?: string;
  url?: string;
  [key: string]: unknown;
}

export interface WrapResult {
  configPath: string;
  backupPath?: string;
  wrapped: string[];
  skipped: string[];
  dryRun: boolean;
  preview: string;
}

const STAGE_MARKER = "mcp-stage";

function isAlreadyWrapped(entry: McpServerEntry): boolean {
  if (typeof entry.command === "string" && entry.command.includes(STAGE_MARKER)) {
    return true;
  }
  if (Array.isArray(entry.command)) {
    return entry.command.some((part) => typeof part === "string" && part.includes(STAGE_MARKER));
  }
  if (Array.isArray(entry.args)) {
    return entry.args.some((part) => typeof part === "string" && part.includes(STAGE_MARKER));
  }
  return false;
}

function getServersMap(root: Record<string, unknown>): {
  key: "mcpServers" | "mcp";
  servers: Record<string, McpServerEntry>;
} | null {
  if (root.mcpServers && typeof root.mcpServers === "object" && !Array.isArray(root.mcpServers)) {
    return { key: "mcpServers", servers: root.mcpServers as Record<string, McpServerEntry> };
  }
  if (root.mcp && typeof root.mcp === "object" && !Array.isArray(root.mcp)) {
    return { key: "mcp", servers: root.mcp as Record<string, McpServerEntry> };
  }
  return null;
}

export function wrapMcpConfig(options: {
  configPath: string;
  cliCommand?: string[];
  dryRun?: boolean;
}): WrapResult {
  const configPath = path.resolve(options.configPath);
  if (!fs.existsSync(configPath)) {
    throw new Error(`MCP config file not found: ${configPath}`);
  }

  const raw = fs.readFileSync(configPath, "utf8");
  const root = JSON.parse(raw) as Record<string, unknown>;
  const map = getServersMap(root);
  if (!map) {
    throw new Error(
      `No "mcpServers" or "mcp" object found in ${configPath}. Supported formats: Claude Desktop, Cursor, OpenCode, VS Code.`
    );
  }

  const stageCmd = options.cliCommand ?? ["npx", "-y", "mcp-stage"];
  const wrapped: string[] = [];
  const skipped: string[] = [];

  for (const [name, entry] of Object.entries(map.servers)) {
    if (!entry || typeof entry !== "object") {
      skipped.push(name);
      continue;
    }
    if (isAlreadyWrapped(entry)) {
      skipped.push(name);
      continue;
    }
    // Skip remote HTTP/SSE servers (only wrap stdio command servers)
    if (entry.url && !entry.command) {
      skipped.push(name);
      continue;
    }

    // OpenCode style: { type: "local", command: ["npx", "-y", "..."] }
    if (Array.isArray(entry.command) && entry.command.length > 0) {
      entry.command = [...stageCmd, "--label", name, "--", ...entry.command];
      wrapped.push(name);
      continue;
    }

    // Standard MCP style: { command: "npx", args: ["-y", "..."] }
    if (typeof entry.command === "string" && entry.command.length > 0) {
      const origCommand = entry.command;
      const origArgs = Array.isArray(entry.args) ? entry.args : [];
      const [newBin, ...newPrefixArgs] = stageCmd;
      entry.command = newBin;
      entry.args = [...newPrefixArgs, "--label", name, "--", origCommand, ...origArgs];
      wrapped.push(name);
      continue;
    }
  }

  const preview = JSON.stringify(root, null, 2);
  const result: WrapResult = {
    configPath,
    wrapped,
    skipped,
    dryRun: Boolean(options.dryRun),
    preview,
  };

  if (!options.dryRun && wrapped.length > 0) {
    const backupPath = `${configPath}.mcp-stage.bak`;
    if (!fs.existsSync(backupPath)) {
      fs.writeFileSync(backupPath, raw, "utf8");
    }
    fs.writeFileSync(configPath, `${preview}\n`, "utf8");
    result.backupPath = backupPath;
  }

  return result;
}

export function unwrapMcpConfig(options: {
  configPath: string;
  dryRun?: boolean;
}): WrapResult {
  const configPath = path.resolve(options.configPath);
  if (!fs.existsSync(configPath)) {
    throw new Error(`MCP config file not found: ${configPath}`);
  }

  const raw = fs.readFileSync(configPath, "utf8");
  const root = JSON.parse(raw) as Record<string, unknown>;
  const map = getServersMap(root);
  if (!map) {
    throw new Error(`No "mcpServers" or "mcp" object found in ${configPath}.`);
  }

  const unwrapped: string[] = [];
  const skipped: string[] = [];

  for (const [name, entry] of Object.entries(map.servers)) {
    if (!entry || typeof entry !== "object" || !isAlreadyWrapped(entry)) {
      skipped.push(name);
      continue;
    }

    if (Array.isArray(entry.command)) {
      const dd = entry.command.indexOf("--");
      if (dd !== -1 && dd + 1 < entry.command.length) {
        entry.command = entry.command.slice(dd + 1);
        unwrapped.push(name);
        continue;
      }
    }

    if (typeof entry.command === "string" && Array.isArray(entry.args)) {
      const dd = entry.args.indexOf("--");
      if (dd !== -1 && dd + 1 < entry.args.length) {
        const inner = entry.args.slice(dd + 1);
        entry.command = inner[0];
        entry.args = inner.slice(1);
        unwrapped.push(name);
        continue;
      }
    }

    skipped.push(name);
  }

  const preview = JSON.stringify(root, null, 2);
  const result: WrapResult = {
    configPath,
    wrapped: unwrapped,
    skipped,
    dryRun: Boolean(options.dryRun),
    preview,
  };

  if (!options.dryRun && unwrapped.length > 0) {
    fs.writeFileSync(configPath, `${preview}\n`, "utf8");
  }

  return result;
}
