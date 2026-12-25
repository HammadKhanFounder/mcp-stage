# Contributing to mcp-stage

Thank you for helping make AI agent tool execution safer and easier to review.

## Quick Setup

```bash
git clone https://github.com/HammadKhanFounder/mcp-stage.git
cd mcp-stage
npm install
npm run verify
```

Requirements:
- Node.js 20 or newer
- Zero runtime dependencies (we only use Node built-ins plus TypeScript for compilation)

## Making a Change

1. Create a branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Keep changes focused and minimal.
3. Add or update tests in `test/` for any behavior change.
4. Run `npm run verify` (compiles TypeScript and runs unit + e2e + UI script syntax tests).
5. Open a pull request describing what changed and why.

## Using AI Coding Agents

Contributions written with Claude Code, OpenCode, Codex, Cursor, or any other agent are welcome. Point your agent at [AGENTS.md](AGENTS.md) first so it follows repository invariants and runs the right verification steps.

## Good First Issues

- Add HTTP/SSE remote MCP proxy support alongside stdio
- Add Slack/GitHub/Postgres domain-specific diff formatters in the Web UI
- Add exportable Markdown or JSON commit audit receipts
- Add a `~/.mcp-stage/config.json` defaults file for global rules
- Add keyboard shortcuts (`j`/`k`, `e`, `d`, `space`) in the Web Review UI
- Add shell completions (bash, zsh, fish, PowerShell)

## Style Notes

- Strict TypeScript (`strict: true`, no unused locals/params).
- Keep error messages direct and actionable.
- Never write non-protocol output to `stdout` in proxy mode.
- Avoid em-dashes in docs, comments, UI strings, and CLI messages.
