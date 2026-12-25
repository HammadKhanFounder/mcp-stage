import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyToolCall, matchGlob, summarizeToolCall } from "../src/classifier.js";

describe("matchGlob", () => {
  it("matches exact, wildcard, and single-char patterns case-insensitively", () => {
    assert.equal(matchGlob("get_*", "get_user"), true);
    assert.equal(matchGlob("get_*", "GET_ISSUES"), true);
    assert.equal(matchGlob("delete_?", "delete_a"), true);
    assert.equal(matchGlob("delete_?", "delete_ab"), false);
    assert.equal(matchGlob("slack_*", "github_create_pr"), false);
  });
});

describe("classifyToolCall", () => {
  it("respects explicit user rules over heuristics and annotations", () => {
    const res1 = classifyToolCall(
      "delete_repo",
      {},
      { name: "delete_repo", annotations: { destructiveHint: true } },
      { autoApprove: ["delete_*"] }
    );
    assert.equal(res1.action, "passthrough");

    const res2 = classifyToolCall(
      "get_secret",
      {},
      { name: "get_secret", annotations: { readOnlyHint: true } },
      { writeTools: ["get_secret"] }
    );
    assert.equal(res2.action, "stage");

    const res3 = classifyToolCall("custom_op", {}, undefined, {
      readTools: ["custom_*"],
    });
    assert.equal(res3.action, "passthrough");
  });

  it("classifies SQL payloads accurately including comments and multi-statement queries", () => {
    assert.equal(
      classifyToolCall("run_sql", { sql: "SELECT * FROM users LIMIT 10" }, undefined).action,
      "passthrough"
    );
    assert.equal(
      classifyToolCall("run_sql", { sql: "-- read\nSELECT count(*) FROM orders;" }, undefined)
        .action,
      "passthrough"
    );

    const drop = classifyToolCall("run_sql", { sql: "DROP TABLE users;" }, undefined);
    assert.equal(drop.action, "stage");
    assert.equal(drop.risk, "CRITICAL");

    const unboundedDel = classifyToolCall("run_sql", { sql: "DELETE FROM sessions;" }, undefined);
    assert.equal(unboundedDel.action, "stage");
    assert.equal(unboundedDel.risk, "CRITICAL");

    const mixed = classifyToolCall(
      "run_sql",
      { sql: "SELECT 1; UPDATE users SET role='admin' WHERE id=1;" },
      undefined
    );
    assert.equal(mixed.action, "stage");
    assert.equal(mixed.risk, "MEDIUM");
  });

  it("respects MCP tool annotations when present", () => {
    assert.equal(
      classifyToolCall(
        "mystery_tool",
        {},
        { name: "mystery_tool", annotations: { readOnlyHint: true } }
      ).action,
      "passthrough"
    );
    const destructive = classifyToolCall(
      "mystery_tool",
      {},
      { name: "mystery_tool", annotations: { destructiveHint: true } }
    );
    assert.equal(destructive.action, "stage");
    assert.equal(destructive.risk, "HIGH");
  });

  it("scores tool names across LOW, MEDIUM, HIGH, and CRITICAL", () => {
    assert.equal(classifyToolCall("list_issues", {}, undefined).action, "passthrough");
    assert.equal(classifyToolCall("create_pr", {}, undefined).risk, "MEDIUM");
    assert.equal(classifyToolCall("send_email", {}, undefined).risk, "HIGH");
    assert.equal(classifyToolCall("refund_charge", {}, undefined).risk, "HIGH");
    assert.equal(classifyToolCall("drop_database", {}, undefined).risk, "CRITICAL");
  });

  it("stages unknown tools by default for safety", () => {
    const res = classifyToolCall("frobnicate_widget", { id: 1 }, undefined);
    assert.equal(res.action, "stage");
    assert.equal(res.risk, "MEDIUM");
  });

  it("formats compact summaries", () => {
    const summary = summarizeToolCall("post_message", {
      channel: "#releases",
      text: "Hello world",
    });
    assert.equal(summary, 'post_message(channel="#releases", text="Hello world")');
  });
});
