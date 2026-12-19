/**
 * Agent Client Protocol (ACP) JSON-RPC 2.0 over stdio wire types.
 * Matches ACP v1 specification as implemented by Antigravity (`agy acp --stdio`),
 * OpenCode (`opencode acp`), `claude-agent-acp`, and `codex-acp`.
 */

export const ACP_PROTOCOL_VERSION = 1;

export interface AcpJsonRpcError {
  code: number;
  data?: unknown;
  message: string;
}

export interface AcpJsonRpcRequest {
  id: number | string;
  jsonrpc: '2.0';
  method: string;
  params?: unknown;
}

export interface AcpJsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: unknown;
}

export interface AcpJsonRpcResponse {
  error?: AcpJsonRpcError;
  id: number | string;
  jsonrpc: '2.0';
  result?: unknown;
}

interface AcpAntigravityCapabilitiesMeta {
  autoReview?: boolean;
  systemPrompt?: {
    append?: boolean;
  };
  tier?: boolean;
}

export interface AcpAgentCapabilities {
  _meta?: {
    antigravity?: AcpAntigravityCapabilitiesMeta;
    [key: string]: unknown;
  };
  loadSession?: boolean;
  mcpCapabilities?: {
    http?: boolean;
    sse?: boolean;
  };
  promptCapabilities?: {
    audio?: boolean;
    embeddedContext?: boolean;
    image?: boolean;
  };
  sessionCapabilities?: {
    close?: Record<string, unknown>;
    fork?: Record<string, unknown>;
    list?: Record<string, unknown>;
    load?: Record<string, unknown>;
    resume?: Record<string, unknown>;
  };
}

export interface AcpInitializeResult {
  agentCapabilities?: AcpAgentCapabilities;
  agentInfo?: {
    name?: string;
    title?: string;
    version?: string;
  };
  authMethods?: Array<{
    description?: string;
    id: string;
    name?: string;
  }>;
  protocolVersion: number;
}

export interface AcpHttpMcpServerConfig {
  headers: Array<{ name: string; value: string }>;
  name: string;
  type: 'http';
  url: string;
}

export interface AcpSessionNewParams {
  _meta?: Record<string, unknown>;
  cwd: string;
  mcpServers: AcpHttpMcpServerConfig[];
}

interface AcpSessionModelInfo {
  description?: string;
  modelId: string;
  name?: string;
}

export interface AcpSessionConfigOptionValue {
  description?: string;
  name?: string;
  value: string;
}

interface AcpSessionConfigOptionGroup {
  group?: string;
  name?: string;
  options: AcpSessionConfigOptionValue[];
}

export interface AcpSessionConfigOption {
  category?: string;
  currentValue?: string;
  description?: string;
  id: string;
  name?: string;
  options?: Array<AcpSessionConfigOptionValue | AcpSessionConfigOptionGroup>;
  type?: string;
}

export interface AcpSessionNewResult {
  configOptions?: AcpSessionConfigOption[];
  models?: {
    availableModels?: AcpSessionModelInfo[];
    currentModelId?: string;
  };
  modes?: {
    availableModes?: Array<{
      description?: string;
      id: string;
      name?: string;
    }>;
    currentModeId?: string;
  };
  sessionId: string;
}

export interface AcpSessionSetConfigOptionParams {
  configId: string;
  sessionId: string;
  value: string;
}

export interface AcpSessionSetModeParams {
  modeId: string;
  sessionId: string;
}

export interface AcpSessionLoadOrResumeParams {
  _meta?: Record<string, unknown>;
  cwd: string;
  mcpServers: AcpHttpMcpServerConfig[];
  sessionId: string;
}

export interface AcpSessionSetModelParams {
  modelId: string;
  sessionId: string;
}

interface AcpTextContentBlock {
  text: string;
  type: 'text';
}

type AcpPromptContentBlock = AcpTextContentBlock;

export interface AcpSessionPromptParams {
  prompt: AcpPromptContentBlock[];
  sessionId: string;
}

interface AcpSessionUsage {
  cachedInputTokens?: number;
  costUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
}

export interface AcpSessionPromptResult {
  stopReason?: string;
  usage?: AcpSessionUsage;
}

export interface AcpPermissionOption {
  kind?:
    | 'allow_always'
    | 'allow_once'
    | 'reject_always'
    | 'reject_once'
    | string;
  name?: string;
  optionId: string;
}

export interface AcpRequestPermissionParams {
  options?: AcpPermissionOption[];
  sessionId?: string;
  toolCall?: {
    _meta?: Record<string, unknown>;
    kind?: string;
    rawInput?: unknown;
    title?: string;
    toolCallId?: string;
  };
}

export interface AcpRequestPermissionResult {
  outcome: { optionId: string; outcome: 'selected' } | { outcome: 'cancelled' };
}

export interface AcpSessionUpdateParams {
  sessionId?: string;
  update?: Record<string, unknown>;
}
