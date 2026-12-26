import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ActionStatus,
  CommitRecord,
  RiskLevel,
  StagedAction,
  StageState,
  UpstreamSpec,
} from "./types.js";

const EMPTY_STATE: StageState = {
  version: 1,
  actions: [],
  commits: [],
};

const LOCK_TIMEOUT_MS = 5000;
const LOCK_STALE_MS = 10000;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms: number): void {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

export function resolveStageHome(explicitHome?: string): string {
  if (explicitHome && explicitHome.trim().length > 0) {
    return path.resolve(explicitHome);
  }
  if (process.env.MCP_STAGE_HOME && process.env.MCP_STAGE_HOME.trim().length > 0) {
    return path.resolve(process.env.MCP_STAGE_HOME);
  }
  return path.join(os.homedir(), ".mcp-stage");
}

function shortId(prefix = ""): string {
  const hex = crypto.randomBytes(4).toString("hex");
  return prefix ? `${prefix}_${hex}` : hex;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class StageStore {
  public readonly homeDir: string;
  public readonly statePath: string;
  private readonly lockPath: string;

  constructor(homeDir?: string) {
    this.homeDir = resolveStageHome(homeDir);
    this.statePath = path.join(this.homeDir, "state.json");
    this.lockPath = path.join(this.homeDir, "state.lock");
    fs.mkdirSync(this.homeDir, { recursive: true });
  }

  private withLock<T>(fn: () => T): T {
    const start = Date.now();
    let fd: number | null = null;

    while (fd === null) {
      try {
        fd = fs.openSync(this.lockPath, "wx");
        fs.writeFileSync(fd, `${process.pid}:${Date.now()}`, "utf8");
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EEXIST") throw err;

        // Evict stale locks left behind by crashed processes
        try {
          const stat = fs.statSync(this.lockPath);
          if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
            fs.unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          continue;
        }

        if (Date.now() - start > LOCK_TIMEOUT_MS) {
          throw new Error(`Timed out waiting for stage lock: ${this.lockPath}`);
        }
        sleepSync(15);
      }
    }

    try {
      return fn();
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
      try {
        fs.unlinkSync(this.lockPath);
      } catch {
        // ignore
      }
    }
  }

  private readUnlocked(): StageState {
    if (!fs.existsSync(this.statePath)) {
      return cloneJson(EMPTY_STATE);
    }
    const raw = fs.readFileSync(this.statePath, "utf8").trim();
    if (!raw) return cloneJson(EMPTY_STATE);
    try {
      const parsed = JSON.parse(raw) as Partial<StageState>;
      return {
        version: 1,
        actions: Array.isArray(parsed.actions) ? parsed.actions : [],
        commits: Array.isArray(parsed.commits) ? parsed.commits : [],
      };
    } catch {
      throw new Error(`Corrupted stage state file: ${this.statePath}`);
    }
  }

  private writeUnlocked(state: StageState): void {
    fs.mkdirSync(this.homeDir, { recursive: true });
    const tmpPath = `${this.statePath}.${process.pid}.${crypto
      .randomBytes(4)
      .toString("hex")}.tmp`;
    const serialized = JSON.stringify(state, null, 2);
    fs.writeFileSync(tmpPath, serialized, "utf8");

    // Windows can briefly return EPERM/EBUSY when renaming over an open file
    let lastErr: unknown;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        fs.renameSync(tmpPath, this.statePath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") {
          break;
        }
        sleepSync(20 * (attempt + 1));
      }
    }

    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup failure
    }
    throw lastErr;
  }

  public read(): StageState {
    return this.withLock(() => this.readUnlocked());
  }

  public listActions(status?: ActionStatus): StagedAction[] {
    const state = this.read();
    if (!status) return state.actions;
    return state.actions.filter((a) => a.status === status);
  }

  public getAction(id: string): StagedAction | undefined {
    const state = this.read();
    return state.actions.find(
      (a) => a.id === id || a.id.startsWith(id)
    );
  }

  public stage(input: {
    toolName: string;
    serverLabel: string;
    upstream: UpstreamSpec;
    arguments: Record<string, unknown>;
    risk: RiskLevel;
    reason: string;
    sessionId: string;
    summary: string;
  }): StagedAction {
    return this.withLock(() => {
      const state = this.readUnlocked();
      const now = new Date().toISOString();
      const action: StagedAction = {
        id: shortId("stg"),
        createdAt: now,
        updatedAt: now,
        status: "pending",
        // CRITICAL actions start unapproved: the reviewer must opt in explicitly,
        // so a plain commit can never execute one by default.
        approved: input.risk !== "CRITICAL",
        edited: false,
        toolName: input.toolName,
        serverLabel: input.serverLabel,
        upstream: cloneJson(input.upstream),
        arguments: cloneJson(input.arguments),
        originalArguments: cloneJson(input.arguments),
        risk: input.risk,
        reason: input.reason,
        sessionId: input.sessionId,
        summary: input.summary,
      };
      state.actions.push(action);
      this.writeUnlocked(state);
      return action;
    });
  }

  public updateArguments(
    id: string,
    newArgs: Record<string, unknown>,
    summary?: string
  ): StagedAction {
    return this.withLock(() => {
      const state = this.readUnlocked();
      const action = state.actions.find((a) => a.id === id || a.id.startsWith(id));
      if (!action) throw new Error(`Staged action not found: ${id}`);
      if (action.status !== "pending") {
        throw new Error(`Cannot edit action ${action.id} with status "${action.status}"`);
      }
      action.arguments = cloneJson(newArgs);
      action.edited =
        JSON.stringify(action.arguments) !== JSON.stringify(action.originalArguments);
      if (summary) action.summary = summary;
      action.updatedAt = new Date().toISOString();
      this.writeUnlocked(state);
      return action;
    });
  }

  public setApproved(id: string, approved: boolean): StagedAction {
    return this.withLock(() => {
      const state = this.readUnlocked();
      const action = state.actions.find((a) => a.id === id || a.id.startsWith(id));
      if (!action) throw new Error(`Staged action not found: ${id}`);
      if (action.status !== "pending") {
        throw new Error(`Cannot toggle action ${action.id} with status "${action.status}"`);
      }
      action.approved = approved;
      action.updatedAt = new Date().toISOString();
      this.writeUnlocked(state);
      return action;
    });
  }

  public drop(id: string): StagedAction {
    return this.withLock(() => {
      const state = this.readUnlocked();
      const action = state.actions.find((a) => a.id === id || a.id.startsWith(id));
      if (!action) throw new Error(`Staged action not found: ${id}`);
      if (action.status !== "pending") {
        throw new Error(`Action ${action.id} is already "${action.status}"`);
      }
      action.status = "dropped";
      action.approved = false;
      action.updatedAt = new Date().toISOString();
      this.writeUnlocked(state);
      return action;
    });
  }

  public dropAllPending(): number {
    return this.withLock(() => {
      const state = this.readUnlocked();
      const now = new Date().toISOString();
      let count = 0;
      for (const action of state.actions) {
        if (action.status === "pending") {
          action.status = "dropped";
          action.approved = false;
          action.updatedAt = now;
          count++;
        }
      }
      this.writeUnlocked(state);
      return count;
    });
  }

  public recordCommit(
    outcomes: Array<{
      id: string;
      status: "committed" | "failed";
      durationMs: number;
      result?: unknown;
      error?: string;
    }>,
    message?: string
  ): CommitRecord {
    return this.withLock(() => {
      const state = this.readUnlocked();
      const commitId = shortId("cmt");
      const now = new Date().toISOString();
      let succeeded = 0;
      let failed = 0;
      let totalDurationMs = 0;

      for (const outcome of outcomes) {
        const action = state.actions.find((a) => a.id === outcome.id);
        if (!action) continue;
        action.status = outcome.status;
        action.executedAt = now;
        action.updatedAt = now;
        action.durationMs = outcome.durationMs;
        action.commitId = commitId;
        if (outcome.status === "committed") {
          action.result = outcome.result;
          action.error = undefined;
          succeeded++;
        } else {
          action.error = outcome.error;
          failed++;
        }
        totalDurationMs += outcome.durationMs;
      }

      const record: CommitRecord = {
        id: commitId,
        committedAt: now,
        actionIds: outcomes.map((o) => o.id),
        succeeded,
        failed,
        totalDurationMs,
        message,
      };
      state.commits.push(record);
      this.writeUnlocked(state);
      return record;
    });
  }

  public clearAll(): void {
    this.withLock(() => {
      this.writeUnlocked(cloneJson(EMPTY_STATE));
    });
  }
}
