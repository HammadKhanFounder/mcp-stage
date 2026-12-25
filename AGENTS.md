# AGENTS.md

Guide for AI coding agents (Claude Code, OpenCode, Codex, Cursor, Gemini CLI) working in this repository.

## Overview

`mcp-stage` is a zero-runtime-dependency TypeScript proxy for stdio Model Context Protocol (MCP) servers. Read-only calls pass through live. Mutating calls are staged locally in a locked JSON store until a human reviews, optionally edits, and commits them.

## Commands

```bash
npm run build        # Compile TypeScript to dist/
npm test             # Run Node built-in test runner on the compiled tests in dist/test/ (listed explicitly in package.json so Windows + Node 20 works, where neither the shell nor Node expands globs)
npm run verify       # Build and run all tests
node dist/src/cli.js demo
```

On Windows PowerShell where `npm.ps1` is disabled, use `npm.cmd`.

## Architecture

- `src/types.ts`: Shared TypeScript interfaces for JSON-RPC, staged actions, commits, and rules.
- `src/classifier.ts`: Glob overrides, MCP annotation checks, SQL inspection, and verb risk scoring.
- `src/store.ts`: Cross-process file-locked JSON changeset store (`~/.mcp-stage/state.json` or `$MCP_STAGE_HOME`).
- `src/jsonrpc.ts`: Newline-delimited JSON-RPC 2.0 stdio transport reader/writer.
- `src/upstream.ts`: Child process lifecycle wrapper for upstream stdio MCP servers.
- `src/proxy.ts`: Core MCP proxy; injects `stage_status` and `stage_drop` meta-tools.
- `src/executor.ts`: Replays approved staged actions against their upstream servers.
- `src/init.ts`: Wraps and unwraps MCP config files (`mcpServers` and OpenCode `mcp`).
- `src/ui.ts`: Local `127.0.0.1` HTTP server and single-page dark-mode Web Review UI.
- `src/demo-server.ts`: Built-in mock MCP server used by `demo` and `test/e2e.test.ts`.
- `src/format.ts`: Terminal ANSI formatters for `status`, `diff`, and `log`.
- `src/cli.ts`: CLI entry point.

## Invariants

- Keep runtime dependencies at zero (Node.js built-ins only).
- Never write logs to `stdout` when running in proxy mode; all proxy logs go to `stderr`.
- Bind the Web UI strictly to `127.0.0.1`, never `0.0.0.0`.
- Escape all dynamic values in the Web UI HTML (`esc(...)`) to prevent XSS from untrusted tool arguments.
- In `src/ui.ts`, remember `UI_HTML` is a TypeScript template literal: escape JavaScript newlines inside inline script strings as `\\n`, not `\n`.
- Avoid em-dashes in docs, comments, UI copy, and CLI output.
- Always run `npm run verify` before opening a pull request.
