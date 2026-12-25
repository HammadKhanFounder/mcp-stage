# mcp-stage

**`git diff` + `git commit` for AI agent actions.**

Stop clicking **"Allow"** 40 times per task, and stop risking `--dangerously-skip-permissions`.

Put `mcp-stage` in front of **any** stdio MCP server (GitHub, Slack, Postgres, Linear, Stripe, Filesystem, and more). Read-only calls pass straight through live. Mutating calls get intercepted and queued into a local staging area with `[STAGED]` receipts so your AI agent finishes its entire plan in one shot.

Then you review the whole cross-service changeset as one atomic diff, edit any argument inline, uncheck anything risky, and run `mcp-stage commit`.

```text
AI Agent (OpenCode / Claude Code / Cursor / Codex / Gemini CLI)
        │  (stdio MCP)
        ▼
   ┌──────────────────────────────────────────┐
   │                mcp-stage                 │
   │  • Read tools  -> pass through live      │
   │  • Write tools -> intercept and stage    │
   │    + returns [STAGED] receipt            │
   │    + risk score (LOW to CRITICAL)        │
   │    + SQL payload inspection              │
   │    + injects stage_status & stage_drop   │
   └──────────────────────────────────────────┘
        │  (on `mcp-stage commit`)
        ▼
  Real Upstream MCP Servers
```

## Why `mcp-stage`?

| Approach | Mid-flow popup spam | Protects non-file actions (Slack, DB, PRs) | Edit args before firing |
| :--- | :--- | :--- | :--- |
| Manual "Allow" prompts | High (30+ clicks) | One call at a time | No |
| Auto-allow / skip permissions | None | No | No |
| Local file rollback tools | None | No (files only) | No |
| **`mcp-stage`** | **None** | **Yes (any stdio MCP server)** | **Yes (CLI + Web UI)** |

## Features

- **Zero runtime dependencies**: Pure Node.js and TypeScript. No native binaries, instant install.
- **Drop-in wrapper**: Works in front of any stdio MCP server with zero server-side changes.
- **One-command onboarding**: `mcp-stage init <config.json>` wraps existing MCP configs (`mcpServers` and OpenCode `mcp`) with automatic `.bak` backups; `mcp-stage unwrap` restores them cleanly.
- **Smart classifier**: Supports `--read-tools`, `--write-tools`, `--auto-approve`, and `--stage-all`; respects MCP `readOnlyHint` / `destructiveHint` annotations; inspects SQL (`SELECT` passes live; `DROP`, `TRUNCATE`, and unbounded `DELETE FROM table;` flag `CRITICAL`).
- **Agent-native self-correction**: Injects `stage_status` and `stage_drop` meta-tools so agents can inspect and clean up their own queued mutations before asking you to commit.
- **Local Web Review UI**: `mcp-stage ui` opens a dark-mode `127.0.0.1` review page with risk badges, inline JSON editing, approve/skip checkboxes, live commit execution, and audit history.
- **Cross-process atomic store**: Locked JSON changeset storage with audit receipts and commit logs.

## 15-Second Demo (Zero API Keys)

```bash
npm install
npm run build
node dist/src/cli.js demo
node dist/src/cli.js diff
node dist/src/cli.js ui
```

Open `http://127.0.0.1:4242` to inspect 4 realistic actions (GitHub PR, Linear issue close, Slack message, and a `CRITICAL` unbounded `DELETE FROM sessions;` that is pre-unchecked). Edit `#general` to `#releases`, drop or keep what you want, and click **Commit Approved**.

## Quick Setup

### Auto-wrap an existing MCP config

```bash
# Preview changes first
mcp-stage init ./opencode.json --dry-run

# Apply changes (creates a .mcp-stage.bak backup)
mcp-stage init ./opencode.json

# Undo anytime
mcp-stage unwrap ./opencode.json
```

### Manual setup

**OpenCode** (`opencode.json`):
```json
{
  "mcp": {
    "github": {
      "type": "local",
      "command": ["npx", "-y", "mcp-stage", "--label", "github", "--", "npx", "-y", "@modelcontextprotocol/server-github"]
    }
  }
}
```

**Claude Code**:
```bash
claude mcp add github -- npx -y mcp-stage --label github -- npx -y @modelcontextprotocol/server-github
```

**Cursor / Claude Desktop / Windsurf** (`mcp.json`):
```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "mcp-stage", "--label", "github", "--", "npx", "-y", "@modelcontextprotocol/server-github"]
    }
  }
}
```

## CLI Reference

```bash
mcp-stage [options] -- <cmd> [args...]            # wrap any stdio MCP server
mcp-stage init <config.json> [--dry-run]          # auto-wrap servers in config
mcp-stage unwrap <config.json> [--dry-run]        # restore original config
mcp-stage status                                  # list pending mutations
mcp-stage diff [id]                               # show full payload diffs
mcp-stage edit <id> --args '{"channel":"#releases"}'  # edit staged args inline
mcp-stage approve <id> | unapprove <id>           # toggle commit inclusion
mcp-stage drop <id> | --all                       # cancel staged action(s)
mcp-stage commit [id...] [-m "msg"] [--all]       # execute approved actions
mcp-stage log                                     # view commit audit history
mcp-stage ui [--port 4242]                        # open local Web Review UI
mcp-stage demo                                    # seed 4 sample actions
```

### Classifier Flags

| Flag | Description |
| :--- | :--- |
| `--label <name>` | Custom server label shown in `diff` and Web UI |
| `--read-tools <globs>` | Comma-separated tool globs always passed through live |
| `--write-tools <globs>` | Comma-separated tool globs always staged |
| `--auto-approve <globs>` | Comma-separated tool globs executed immediately |
| `--stage-all` | Stage every tool call, including reads |
| `--home <dir>` | Custom state directory (default: `~/.mcp-stage` or `$MCP_STAGE_HOME`) |
| `--quiet` | Suppress stderr proxy logs |

## Security

- The Web UI binds strictly to `127.0.0.1` and HTML-escapes all tool payloads.
- Secret environment variables are never written to `state.json`.
- Unknown tools default to **staged** instead of executing automatically.

See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## Contributing

Contributions from humans and AI coding agents (Claude Code, OpenCode, Codex, Cursor, and others) are welcome.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup and good first issues.
- Read [AGENTS.md](AGENTS.md) for repository architecture and invariants.

```bash
npm run verify
```

## License

MIT
