import http from "node:http";
import { summarizeToolCall } from "./classifier.js";
import { commitStagedActions } from "./executor.js";
import { StageStore } from "./store.js";
import type { UpstreamSpec } from "./types.js";

const UI_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>mcp-stage: git diff for AI agent actions</title>
  <style>
    :root {
      --bg: #0b0d10;
      --surface: #12161c;
      --surface-2: #181d25;
      --border: #262d38;
      --text: #e6edf3;
      --muted: #8b949e;
      --accent: #58a6ff;
      --green: #3fb950;
      --yellow: #d29922;
      --orange: #f0883e;
      --red: #f85149;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      line-height: 1.5;
    }
    .container { max-width: 1080px; margin: 0 auto; padding: 24px 20px 64px; }
    header {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 16px; padding-bottom: 18px; border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo {
      width: 34px; height: 34px; border-radius: 9px;
      background: linear-gradient(135deg, #238636, #1f6feb);
      display: grid; place-items: center; font-weight: 800; font-family: var(--mono);
      font-size: 16px; color: #fff;
    }
    h1 { margin: 0; font-size: 20px; letter-spacing: -0.02em; }
    .subtitle { color: var(--muted); font-size: 13px; margin-top: 2px; }
    .actions-bar { display: flex; flex-wrap: wrap; gap: 8px; }
    button {
      border: 1px solid var(--border); background: var(--surface-2); color: var(--text);
      padding: 8px 13px; border-radius: 7px; font-size: 13px; font-weight: 500;
      cursor: pointer; transition: 0.12s ease;
    }
    button:hover:not(:disabled) { border-color: #485466; background: #1f2631; }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    button.primary { background: #238636; border-color: #2ea043; color: #fff; }
    button.primary:hover:not(:disabled) { background: #2ea043; }
    button.danger { color: var(--red); }
    button.danger:hover:not(:disabled) { background: rgba(248,81,73,0.12); border-color: var(--red); }
    .stats {
      display: flex; flex-wrap: wrap; gap: 10px; margin: 18px 0 14px;
      align-items: center; justify-content: space-between;
    }
    .tabs { display: flex; gap: 6px; flex-wrap: wrap; }
    .tab {
      background: transparent; border: 1px solid transparent; color: var(--muted);
      padding: 6px 12px; border-radius: 6px; font-size: 13px;
    }
    .tab.active { background: var(--surface); border-color: var(--border); color: var(--text); }
    .pill {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 11px; font-weight: 600; font-family: var(--mono);
      padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border);
      text-transform: uppercase; letter-spacing: 0.03em;
    }
    .pill.LOW { color: var(--green); border-color: rgba(63,185,80,.35); background: rgba(63,185,80,.08); }
    .pill.MEDIUM { color: var(--yellow); border-color: rgba(210,153,34,.35); background: rgba(210,153,34,.08); }
    .pill.HIGH { color: var(--orange); border-color: rgba(240,136,62,.35); background: rgba(240,136,62,.08); }
    .pill.CRITICAL { color: #fff; border-color: var(--red); background: #b62324; }
    .pill.server { color: var(--accent); border-color: rgba(88,166,255,.35); background: rgba(88,166,255,.08); }
    .pill.edited { color: #d2a8ff; border-color: rgba(210,168,255,.35); background: rgba(210,168,255,.08); }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 10px;
      margin-bottom: 12px; overflow: hidden;
    }
    .card.skipped { opacity: 0.62; }
    .card-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 10px; padding: 12px 14px; background: var(--surface-2); border-bottom: 1px solid var(--border);
    }
    .card-title { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
    .card-title input[type="checkbox"] { width: 16px; height: 16px; accent-color: var(--green); cursor: pointer; }
    .id { font-family: var(--mono); font-size: 12px; color: var(--muted); }
    .tool-name { font-family: var(--mono); font-size: 14px; font-weight: 700; color: var(--text); }
    .card-body { padding: 12px 14px; }
    .reason { font-size: 12px; color: var(--muted); margin-bottom: 10px; }
    pre.diff {
      margin: 0; padding: 12px; border-radius: 7px; background: #090c10;
      border: 1px solid var(--border); font-family: var(--mono); font-size: 12.5px;
      overflow-x: auto; color: #aff5b4;
    }
    pre.diff.orig { color: #ffdcd7; margin-top: 8px; opacity: 0.8; }
    textarea.editor {
      width: 100%; min-height: 120px; padding: 11px; border-radius: 7px;
      background: #090c10; color: var(--text); border: 1px solid var(--accent);
      font-family: var(--mono); font-size: 12.5px; resize: vertical;
    }
    .toast {
      margin-bottom: 14px; padding: 10px 14px; border-radius: 8px;
      font-size: 13px; border: 1px solid var(--border); background: var(--surface-2);
    }
    .toast.ok { border-color: rgba(63,185,80,.45); color: #aff5b4; }
    .toast.err { border-color: rgba(248,81,73,.45); color: #ffdcd7; }
    .empty {
      text-align: center; padding: 56px 24px; border: 1px dashed var(--border);
      border-radius: 10px; color: var(--muted);
    }
    .empty h2 { color: var(--text); margin: 0 0 6px; font-size: 17px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="brand">
        <div class="logo">±</div>
        <div>
          <h1>mcp-stage</h1>
          <div class="subtitle">git diff + git commit for AI agent actions</div>
        </div>
      </div>
      <div class="actions-bar">
        <button id="refreshBtn">Refresh</button>
        <button id="seedBtn">Seed Demo</button>
        <button id="dropAllBtn" class="danger">Drop All</button>
        <button id="commitBtn" class="primary">Commit Approved</button>
      </div>
    </header>

    <div id="toast" class="toast" style="display:none; margin-top:14px;"></div>

    <div class="stats">
      <div class="tabs" id="tabs"></div>
      <div id="summary" style="font-size:12.5px; color:var(--muted);"></div>
    </div>

    <main id="list"></main>
  </div>

  <script>
    let state = { actions: [], commits: [] };
    let activeTab = "pending";
    let editingId = null;

    function esc(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function showToast(msg, kind = "ok") {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.className = "toast " + kind;
      el.style.display = "block";
      setTimeout(() => { el.style.display = "none"; }, 5000);
    }

    async function api(path, method = "GET", body) {
      const res = await fetch(path, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
      return data;
    }

    async function load() {
      try {
        state = await api("/api/state");
        render();
      } catch (err) {
        showToast(err.message, "err");
      }
    }

    function render() {
      const counts = {
        pending: state.actions.filter(a => a.status === "pending").length,
        committed: state.actions.filter(a => a.status === "committed").length,
        failed: state.actions.filter(a => a.status === "failed").length,
        dropped: state.actions.filter(a => a.status === "dropped").length,
        all: state.actions.length,
      };
      const approvedPending = state.actions.filter(a => a.status === "pending" && a.approved).length;
      const critCount = state.actions.filter(a => a.status === "pending" && a.risk === "CRITICAL").length;

      document.getElementById("commitBtn").textContent =
        approvedPending > 0 ? "Commit Approved (" + approvedPending + ")" : "Commit Approved";
      document.getElementById("commitBtn").disabled = approvedPending === 0;
      document.getElementById("dropAllBtn").disabled = counts.pending === 0;

      document.getElementById("tabs").innerHTML = ["pending", "committed", "failed", "dropped", "all"]
        .map(t => '<button class="tab ' + (activeTab === t ? "active" : "") + '" data-tab="' + t + '">' +
          t.charAt(0).toUpperCase() + t.slice(1) + ' (' + counts[t] + ')</button>')
        .join("");

      document.querySelectorAll("[data-tab]").forEach(btn => {
        btn.onclick = () => { activeTab = btn.dataset.tab; editingId = null; render(); };
      });

      document.getElementById("summary").textContent =
        critCount > 0
          ? critCount + " CRITICAL action(s) in queue • " + state.commits.length + " commit(s)"
          : state.commits.length + " commit(s) recorded";

      const items = activeTab === "all"
        ? [...state.actions].reverse()
        : state.actions.filter(a => a.status === activeTab).reverse();

      const list = document.getElementById("list");
      if (items.length === 0) {
        list.innerHTML = '<div class="empty"><h2>Nothing here</h2>' +
          (activeTab === "pending"
            ? '<p>Your stage is clean. Wrap any MCP server with <code>mcp-stage -- &lt;cmd&gt;</code> or click <strong>Seed Demo</strong> above.</p>'
            : '<p>No actions with status <code>' + esc(activeTab) + '</code>.</p>') +
          '</div>';
        return;
      }

      list.innerHTML = items.map(a => {
        const isPending = a.status === "pending";
        const isEditing = editingId === a.id;
        return '<div class="card ' + (isPending && !a.approved ? "skipped" : "") + '">' +
          '<div class="card-head">' +
            '<div class="card-title">' +
              (isPending ? '<input type="checkbox" data-toggle="' + esc(a.id) + '" ' + (a.approved ? "checked" : "") + ' title="Approve for commit" />' : '') +
              '<span class="tool-name">' + esc(a.toolName) + '</span>' +
              '<span class="pill ' + esc(a.risk) + '">' + esc(a.risk) + '</span>' +
              '<span class="pill server">' + esc(a.serverLabel) + '</span>' +
              (a.edited ? '<span class="pill edited">EDITED</span>' : '') +
              '<span class="id">' + esc(a.id) + '</span>' +
            '</div>' +
            '<div style="display:flex; gap:6px; align-items:center;">' +
              (isPending && !isEditing ? '<button data-edit="' + esc(a.id) + '">Edit</button>' : '') +
              (isPending && !isEditing ? '<button class="danger" data-drop="' + esc(a.id) + '">Drop</button>' : '') +
              (!isPending ? '<span class="pill">' + esc(a.status) + (a.durationMs != null ? " • " + a.durationMs + "ms" : "") + '</span>' : '') +
            '</div>' +
          '</div>' +
          '<div class="card-body">' +
            '<div class="reason">' + esc(a.reason) + ' • ' + esc(a.createdAt) + '</div>' +
            (isEditing
              ? '<textarea class="editor" id="editor-' + esc(a.id) + '">' + esc(JSON.stringify(a.arguments, null, 2)) + '</textarea>' +
                '<div style="display:flex; gap:8px; margin-top:8px;">' +
                  '<button class="primary" data-save="' + esc(a.id) + '">Save Changes</button>' +
                  '<button data-cancel="1">Cancel</button>' +
                '</div>'
              : '<pre class="diff">' + esc(JSON.stringify(a.arguments, null, 2)) + '</pre>' +
                (a.edited ? '<pre class="diff orig">// original\\n' + esc(JSON.stringify(a.originalArguments, null, 2)) + '</pre>' : '')
            ) +
            (a.error ? '<div class="toast err" style="margin-top:10px; margin-bottom:0;">Error: ' + esc(a.error) + '</div>' : '') +
            (a.result ? '<pre class="diff" style="margin-top:8px; color:var(--accent);">// result\\n' + esc(JSON.stringify(a.result, null, 2)) + '</pre>' : '') +
          '</div>' +
        '</div>';
      }).join("");

      document.querySelectorAll("[data-toggle]").forEach(el => {
        el.onchange = async () => {
          try {
            await api("/api/actions/" + encodeURIComponent(el.dataset.toggle) + "/approve", "POST", { approved: el.checked });
            await load();
          } catch (err) { showToast(err.message, "err"); }
        };
      });
      document.querySelectorAll("[data-drop]").forEach(el => {
        el.onclick = async () => {
          try {
            await api("/api/actions/" + encodeURIComponent(el.dataset.drop) + "/drop", "POST");
            showToast("Dropped " + el.dataset.drop);
            await load();
          } catch (err) { showToast(err.message, "err"); }
        };
      });
      document.querySelectorAll("[data-edit]").forEach(el => {
        el.onclick = () => { editingId = el.dataset.edit; render(); };
      });
      document.querySelectorAll("[data-cancel]").forEach(el => {
        el.onclick = () => { editingId = null; render(); };
      });
      document.querySelectorAll("[data-save]").forEach(el => {
        el.onclick = async () => {
          const id = el.dataset.save;
          const raw = document.getElementById("editor-" + id).value;
          try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              throw new Error("Arguments must be a JSON object");
            }
            await api("/api/actions/" + encodeURIComponent(id) + "/edit", "POST", { arguments: parsed });
            editingId = null;
            showToast("Saved changes to " + id);
            await load();
          } catch (err) { showToast(err.message, "err"); }
        };
      });
    }

    document.getElementById("refreshBtn").onclick = load;
    document.getElementById("seedBtn").onclick = async () => {
      try {
        await api("/api/seed-demo", "POST");
        activeTab = "pending";
        showToast("Seeded 4 realistic cross-service demo actions!");
        await load();
      } catch (err) { showToast(err.message, "err"); }
    };
    document.getElementById("dropAllBtn").onclick = async () => {
      try {
        const res = await api("/api/drop-all", "POST");
        showToast("Dropped " + res.dropped + " pending action(s).");
        await load();
      } catch (err) { showToast(err.message, "err"); }
    };
    document.getElementById("commitBtn").onclick = async () => {
      const btn = document.getElementById("commitBtn");
      btn.disabled = true;
      btn.textContent = "Committing...";
      try {
        const res = await api("/api/commit", "POST", {});
        if (!res.commit) {
          showToast("No approved actions to commit.");
        } else {
          showToast("Commit " + res.commit.id + ": " + res.commit.succeeded + " succeeded, " + res.commit.failed + " failed.");
        }
        await load();
      } catch (err) {
        showToast(err.message, "err");
        await load();
      }
    };

    load();
    setInterval(() => { if (!editingId) load(); }, 3000);
  </script>
</body>
</html>`;

export function seedDemoActions(store: StageStore, cliPath: string): number {
  const upstream: UpstreamSpec = {
    command: process.execPath,
    args: [cliPath, "__demo-server"],
    serverName: "demo-workspace",
  };

  const samples = [
    {
      toolName: "create_pr",
      serverLabel: "github",
      risk: "MEDIUM" as const,
      reason: 'Tool name contains mutating verb "create"',
      arguments: {
        repo: "acme/web",
        title: "Release v2.4.0: streaming diffs",
        branch: "release/v2.4.0",
        base: "main",
        body: "Automated release PR with changelog and updated lockfile.",
      },
    },
    {
      toolName: "close_issue",
      serverLabel: "linear",
      risk: "MEDIUM" as const,
      reason: 'Tool name contains mutating verb "close"',
      arguments: {
        repo: "acme/web",
        issue_id: 142,
        reason: "Resolved in PR #891",
      },
    },
    {
      toolName: "post_message",
      serverLabel: "slack",
      risk: "HIGH" as const,
      reason: "MCP annotation: destructiveHint=true",
      arguments: {
        channel: "#general",
        text: "v2.4.0 is live! Check out streaming diffs and faster indexing.",
      },
    },
    {
      toolName: "run_sql",
      serverLabel: "postgres",
      risk: "CRITICAL" as const,
      reason: "Destructive SQL statement detected (DROP / TRUNCATE / unbounded DELETE)",
      arguments: {
        sql: "DELETE FROM sessions;",
      },
    },
  ];

  for (const s of samples) {
    const action = store.stage({
      toolName: s.toolName,
      serverLabel: s.serverLabel,
      upstream,
      arguments: s.arguments,
      risk: s.risk,
      reason: s.reason,
      sessionId: "ses_demo",
      summary: summarizeToolCall(s.toolName, s.arguments),
    });
    // Pre-unapprove the CRITICAL unbounded DELETE so the reviewer sees the guard in action
    if (s.risk === "CRITICAL") {
      store.setApproved(action.id, false);
    }
  }

  return samples.length;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

export function startUiServer(
  store: StageStore,
  cliPath: string,
  port = 4242
): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
        const pathname = url.pathname;
        const method = req.method ?? "GET";

        if (method === "GET" && pathname === "/") {
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          });
          res.end(UI_HTML);
          return;
        }

        if (method === "GET" && pathname === "/api/state") {
          sendJson(res, 200, store.read());
          return;
        }

        if (method === "POST" && pathname === "/api/seed-demo") {
          const count = seedDemoActions(store, cliPath);
          sendJson(res, 200, { seeded: count });
          return;
        }

        if (method === "POST" && pathname === "/api/drop-all") {
          const dropped = store.dropAllPending();
          sendJson(res, 200, { dropped });
          return;
        }

        if (method === "POST" && pathname === "/api/commit") {
          const body = await readJsonBody(req);
          const result = await commitStagedActions({
            store,
            message: typeof body.message === "string" ? body.message : undefined,
          });
          sendJson(res, 200, result);
          return;
        }

        const match = pathname.match(/^\/api\/actions\/([^/]+)\/(approve|drop|edit)$/);
        if (method === "POST" && match) {
          const id = decodeURIComponent(match[1]);
          const op = match[2];
          const body = await readJsonBody(req);

          if (op === "approve") {
            const action = store.setApproved(id, Boolean(body.approved));
            sendJson(res, 200, { action });
            return;
          }
          if (op === "drop") {
            const action = store.drop(id);
            sendJson(res, 200, { action });
            return;
          }
          if (op === "edit") {
            const args = body.arguments;
            if (!args || typeof args !== "object" || Array.isArray(args)) {
              sendJson(res, 400, { error: "arguments must be a JSON object" });
              return;
            }
            const existing = store.getAction(id);
            if (!existing) {
              sendJson(res, 404, { error: `Action not found: ${id}` });
              return;
            }
            const newArgs = args as Record<string, unknown>;
            const action = store.updateArguments(
              id,
              newArgs,
              summarizeToolCall(existing.toolName, newArgs)
            );
            sendJson(res, 200, { action });
            return;
          }
        }

        sendJson(res, 404, { error: "Not found" });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({ server, url: `http://127.0.0.1:${actualPort}` });
    });
  });
}
