export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type ActionStatus =
  | "pending"
  | "committed"
  | "failed"
  | "dropped";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcResponse;

export interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: McpToolAnnotations;
  [key: string]: unknown;
}

export interface UpstreamSpec {
  command: string;
  args: string[];
  cwd?: string;
  serverName?: string;
}

export interface StagedAction {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: ActionStatus;
  approved: boolean;
  edited: boolean;
  toolName: string;
  serverLabel: string;
  upstream: UpstreamSpec;
  arguments: Record<string, unknown>;
  originalArguments: Record<string, unknown>;
  risk: RiskLevel;
  reason: string;
  sessionId: string;
  summary: string;
  executedAt?: string;
  durationMs?: number;
  result?: unknown;
  error?: string;
  commitId?: string;
}

export interface CommitRecord {
  id: string;
  committedAt: string;
  actionIds: string[];
  succeeded: number;
  failed: number;
  totalDurationMs: number;
  message?: string;
}

export interface StageState {
  version: 1;
  actions: StagedAction[];
  commits: CommitRecord[];
}

export interface ClassifierRules {
  readTools?: string[];
  writeTools?: string[];
  autoApprove?: string[];
  stageAll?: boolean;
}

export interface ClassificationResult {
  action: "passthrough" | "stage";
  risk: RiskLevel;
  reason: string;
}
