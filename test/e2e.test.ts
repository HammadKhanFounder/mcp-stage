import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, it } from "node:test";
import { commitStagedActions } from "../src/executor.js";
import { StageStore } from "../src/store.js";
import { startUiServer } from "../src/ui.js";
import { UpstreamClient } from "../src/upstream.js";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(THIS_DIR, "../src/cli.js");

function textOf(resp: { result?: unknown }): string {
  const r = resp.result as { content?: Array<{ text?: string }> } | undefined;
  return r?.content?.[0]?.text ?? "";
}

describe("end-to-end MCP proxy, commit executor, and Web UI", () => {
  let tmpDir: string;
  let store: StageStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-stage-e2e-"));
    store = new StageStore(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("passes reads live, stages writes, supports meta-tools, edits, and commits cleanly", async () => {
    const client = new UpstreamClient(
      {
        command: process.execPath,
        args: [
          CLI_PATH,
          "--home",
          tmpDir,
          "--label",
          "demo",
          "--quiet",
          "--",
          process.execPath,
          CLI_PATH,
          "__demo-server",
        ],
      },
      undefined,
      false
    );

    try {
      client.start();
      const init = await client.initialize({ name: "e2e-test", version: "0.0.1" });
      assert.equal(init.error, undefined);

      // tools/list should include upstream tools AND injected stage_* meta-tools
      const listResp = await client.request("tools/list");
      const tools = (listResp.result as { tools: Array<{ name: string }> }).tools;
      const names = tools.map((t) => t.name);
      assert.ok(names.includes("list_issues"));
      assert.ok(names.includes("post_message"));
      assert.ok(names.includes("stage_status"));
      assert.ok(names.includes("stage_drop"));

      // Read tool passes straight through live
      const readResp = await client.request("tools/call", {
        name: "list_issues",
        arguments: { repo: "acme/web" },
      });
      assert.ok(textOf(readResp).includes("Refactor auth middleware"));
      assert.equal(store.listActions("pending").length, 0);

      // Read-only SQL passes straight through live
      const sqlReadResp = await client.request("tools/call", {
        name: "run_sql",
        arguments: { sql: "SELECT count(*) FROM sessions" },
      });
      assert.ok(textOf(sqlReadResp).includes("stale_sessions"));
      assert.equal(store.listActions("pending").length, 0);

      // Mutating calls are staged instead of executed
      const prResp = await client.request("tools/call", {
        name: "create_pr",
        arguments: { repo: "acme/web", title: "v2.4.0", branch: "release" },
      });
      assert.ok(textOf(prResp).includes("[STAGED - NOT YET EXECUTED]"));

      const slackResp = await client.request("tools/call", {
        name: "post_message",
        arguments: { channel: "#general", text: "Deploying now" },
      });
      assert.ok(textOf(slackResp).includes("[STAGED - NOT YET EXECUTED]"));

      const sqlDelResp = await client.request("tools/call", {
        name: "run_sql",
        arguments: { sql: "DELETE FROM sessions;" },
      });
      assert.ok(textOf(sqlDelResp).includes("Risk: CRITICAL"));

      assert.equal(store.listActions("pending").length, 3);

      // Agent calls stage_status meta-tool
      const statusResp = await client.request("tools/call", {
        name: "stage_status",
        arguments: {},
      });
      assert.ok(textOf(statusResp).includes("3 staged mutation(s)"));

      // Agent self-corrects by dropping the CRITICAL DELETE
      const pending = store.listActions("pending");
      const critical = pending.find((a) => a.risk === "CRITICAL");
      assert.ok(critical);
      const dropResp = await client.request("tools/call", {
        name: "stage_drop",
        arguments: { id: critical.id },
      });
      assert.ok(textOf(dropResp).includes("Dropped staged action"));
      assert.equal(store.listActions("pending").length, 2);

      // Human edits Slack channel from #general to #releases before committing
      const slackAction = store
        .listActions("pending")
        .find((a) => a.toolName === "post_message");
      assert.ok(slackAction);
      store.updateArguments(slackAction.id, {
        channel: "#releases",
        text: "Deploying now",
      });

      // Execute approved actions against the real demo server
      const { commit, outcomes } = await commitStagedActions({
        store,
        message: "Approved release actions",
      });
      assert.ok(commit);
      assert.equal(commit.succeeded, 2);
      assert.equal(commit.failed, 0);
      assert.equal(outcomes.length, 2);

      const slackOutcome = outcomes.find((o) => o.toolName === "post_message");
      assert.ok(slackOutcome);
      assert.ok(JSON.stringify(slackOutcome.result).includes("#releases"));
      assert.equal(store.listActions("pending").length, 0);
    } finally {
      client.close();
    }
  });

  it("serves the Web Review UI and API safely on localhost", async () => {
    const { server, url } = await startUiServer(store, CLI_PATH, 0);
    try {
      const htmlRes = await fetch(url);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes("mcp-stage"));
      // Ensure inline browser script parses cleanly with no SyntaxError
      const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
      assert.ok(scriptMatch, "Expected inline <script> block in UI HTML");
      assert.doesNotThrow(() => new Function(scriptMatch[1]));

      const seedRes = await fetch(`${url}/api/seed-demo`, { method: "POST" });
      assert.equal(seedRes.status, 200);
      const seedData = (await seedRes.json()) as { seeded: number };
      assert.equal(seedData.seeded, 4);

      const stateRes = await fetch(`${url}/api/state`);
      const stateData = (await stateRes.json()) as {
        actions: Array<{ id: string; risk: string; approved: boolean }>;
      };
      assert.equal(stateData.actions.length, 4);
      const crit = stateData.actions.find((a) => a.risk === "CRITICAL");
      assert.equal(crit?.approved, false);

      // Commit via API executes only the 3 approved demo actions
      const commitRes = await fetch(`${url}/api/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "ui commit" }),
      });
      assert.equal(commitRes.status, 200);
      const commitData = (await commitRes.json()) as {
        commit: { succeeded: number; failed: number };
      };
      assert.equal(commitData.commit.succeeded, 3);
      assert.equal(commitData.commit.failed, 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
