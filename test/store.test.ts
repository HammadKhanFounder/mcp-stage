import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { StageStore } from "../src/store.js";

describe("StageStore", () => {
  let tmpDir: string;
  let store: StageStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-stage-store-"));
    store = new StageStore(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("stages, edits, approves/unapproves, drops, and persists state atomically", () => {
    const a1 = store.stage({
      toolName: "post_message",
      serverLabel: "slack",
      upstream: { command: "node", args: ["server.js"] },
      arguments: { channel: "#general", text: "hi" },
      risk: "HIGH",
      reason: "test",
      sessionId: "ses_1",
      summary: 'post_message(channel="#general")',
    });

    assert.equal(a1.status, "pending");
    assert.equal(a1.approved, true);
    assert.equal(a1.edited, false);

    // Edit preserves originalArguments
    const edited = store.updateArguments(
      a1.id,
      { channel: "#releases", text: "hi" },
      'post_message(channel="#releases")'
    );
    assert.equal(edited.edited, true);
    assert.deepEqual(edited.originalArguments, { channel: "#general", text: "hi" });
    assert.deepEqual(edited.arguments, { channel: "#releases", text: "hi" });

    // Edit back to original clears edited flag
    const reverted = store.updateArguments(a1.id, { channel: "#general", text: "hi" });
    assert.equal(reverted.edited, false);

    // Toggle approval
    const skipped = store.setApproved(a1.id, false);
    assert.equal(skipped.approved, false);

    // Prefix lookup works across fresh store instance
    const freshStore = new StageStore(tmpDir);
    const found = freshStore.getAction(a1.id.slice(0, 7));
    assert.equal(found?.id, a1.id);

    // Drop marks action dropped
    const dropped = freshStore.drop(a1.id);
    assert.equal(dropped.status, "dropped");
    assert.equal(dropped.approved, false);
    assert.equal(freshStore.listActions("pending").length, 0);
  });

  it("records commit history for succeeded and failed actions", () => {
    const a1 = store.stage({
      toolName: "create_pr",
      serverLabel: "github",
      upstream: { command: "node", args: ["s.js"] },
      arguments: { title: "v1" },
      risk: "MEDIUM",
      reason: "test",
      sessionId: "ses_1",
      summary: 'create_pr(title="v1")',
    });
    const a2 = store.stage({
      toolName: "send_email",
      serverLabel: "mail",
      upstream: { command: "node", args: ["s.js"] },
      arguments: { to: "a@b.com" },
      risk: "HIGH",
      reason: "test",
      sessionId: "ses_1",
      summary: 'send_email(to="a@b.com")',
    });

    const commit = store.recordCommit(
      [
        { id: a1.id, status: "committed", durationMs: 42, result: { ok: true } },
        { id: a2.id, status: "failed", durationMs: 11, error: "SMTP refused" },
      ],
      "release wave"
    );

    assert.equal(commit.succeeded, 1);
    assert.equal(commit.failed, 1);
    assert.equal(commit.totalDurationMs, 53);

    const state = store.read();
    assert.equal(state.commits.length, 1);
    assert.equal(state.actions.find((a) => a.id === a1.id)?.status, "committed");
    assert.equal(state.actions.find((a) => a.id === a2.id)?.error, "SMTP refused");
  });

  it("stages CRITICAL actions unapproved so commit skips them by default", () => {
    const crit = store.stage({
      toolName: "run_sql",
      serverLabel: "db",
      upstream: { command: "node", args: ["db.js"] },
      arguments: { sql: "DELETE FROM sessions;" },
      risk: "CRITICAL",
      reason: "unbounded DELETE",
      sessionId: "ses_1",
      summary: "run_sql(DELETE FROM sessions;)",
    });
    assert.equal(crit.approved, false);
    // Reviewer can still opt in explicitly
    assert.equal(store.setApproved(crit.id, true).approved, true);
  });
});
