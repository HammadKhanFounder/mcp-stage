import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { unwrapMcpConfig, wrapMcpConfig } from "../src/init.js";

describe("init / unwrap MCP config", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-stage-init-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("wraps and unwraps standard mcpServers config safely with backup", () => {
    const cfgPath = path.join(tmpDir, "mcp.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          mcpServers: {
            github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
            remote: { url: "https://example.com/mcp" },
          },
        },
        null,
        2
      ),
      "utf8"
    );

    const wrapped = wrapMcpConfig({ configPath: cfgPath });
    assert.deepEqual(wrapped.wrapped, ["github"]);
    assert.deepEqual(wrapped.skipped, ["remote"]);
    assert.ok(wrapped.backupPath && fs.existsSync(wrapped.backupPath));

    const afterWrap = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as {
      mcpServers: { github: { command: string; args: string[] } };
    };
    assert.equal(afterWrap.mcpServers.github.command, "npx");
    assert.deepEqual(afterWrap.mcpServers.github.args, [
      "-y",
      "mcp-stage",
      "--label",
      "github",
      "--",
      "npx",
      "-y",
      "@modelcontextprotocol/server-github",
    ]);

    // Running wrap again skips already wrapped server
    const wrappedAgain = wrapMcpConfig({ configPath: cfgPath });
    assert.deepEqual(wrappedAgain.wrapped, []);
    assert.deepEqual(wrappedAgain.skipped, ["github", "remote"]);

    // Unwrap restores the original command and args
    const unwrapped = unwrapMcpConfig({ configPath: cfgPath });
    assert.deepEqual(unwrapped.wrapped, ["github"]);

    const afterUnwrap = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as {
      mcpServers: { github: { command: string; args: string[] } };
    };
    assert.equal(afterUnwrap.mcpServers.github.command, "npx");
    assert.deepEqual(afterUnwrap.mcpServers.github.args, [
      "-y",
      "@modelcontextprotocol/server-github",
    ]);
  });

  it("wraps and unwraps OpenCode local array command format", () => {
    const cfgPath = path.join(tmpDir, "opencode.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          mcp: {
            fs: { type: "local", command: ["npx", "-y", "@modelcontextprotocol/server-filesystem", "."] },
          },
        },
        null,
        2
      ),
      "utf8"
    );

    const dry = wrapMcpConfig({ configPath: cfgPath, dryRun: true });
    assert.deepEqual(dry.wrapped, ["fs"]);
    assert.equal(dry.backupPath, undefined);

    const wrapped = wrapMcpConfig({ configPath: cfgPath });
    assert.deepEqual(wrapped.wrapped, ["fs"]);

    const unwrapped = unwrapMcpConfig({ configPath: cfgPath });
    assert.deepEqual(unwrapped.wrapped, ["fs"]);

    const restored = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as {
      mcp: { fs: { command: string[] } };
    };
    assert.deepEqual(restored.mcp.fs.command, [
      "npx",
      "-y",
      "@modelcontextprotocol/server-filesystem",
      ".",
    ]);
  });
});
