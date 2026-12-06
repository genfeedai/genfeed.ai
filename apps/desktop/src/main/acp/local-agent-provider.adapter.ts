import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopCliAgentErrorCode,
  DesktopCliAgentEvent,
  DesktopLocalAgentTransport,
  IDesktopCliAgentMcpOutput,
  IDesktopCliAgentToolCall,
  IDesktopCliAgentTurnRequest,
  IDesktopCliAgentUsage,
} from '@genfeedai/contracts/desktop';
import {
  buildClaudeCliArgs,
  buildCodexCliArgs,
  type ClaudeMcpConfigFile,
  writeClaudeMcpConfig,
} from '../cli-agent-args.util';
import { buildDesktopCliAgentPageContextPrompt } from '../cli-agent-page-context.util';
import {
  type DesktopCliAgentRuntimeDefinition,
  GENFEED_MCP_SERVER_NAME,
  GENFEED_MCP_TOKEN_ENV_VAR,
} from '../cli-agent-runtime.constants';
import {
  type CliAgentParsedResult,
  createCliAgentStreamParser,
} from '../cli-agent-stream-parser';
import type { AcpPermissionBroker } from './acp-permission-broker';
import type {
  AcpHttpMcpServerConfig,
  AcpSessionUpdateParams,
} from './acp-protocol.types';
import type {
  AcpPooledSession,
  AcpSessionManager,
} from './acp-session-manager';
import { AcpProcessError, AcpRpcError } from './acp-stdio-client';

const STDERR_TAIL_BYTES = 4_096;
const GENFEED_MCP_TOOL_PREFIX = `mcp__${GENFEED_MCP_SERVER_NAME}__`;
const MAX_SUMMARY_LENGTH = 200;
const SAFE_OUTPUT_URL_PATTERN = /^(?:https?:\/\/|\/)/i;
const VIDEO_URL_PATTERN = /\.(?:mp4|mov|webm)(?:[?#]|$)/i;
const AUDIO_URL_PATTERN = /\.(?:mp3|wav|m4a|ogg)(?:[?#]|$)/i;

export type LocalAgentSpawnProcess = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => ChildProcess;

interface LocalAgentFailureClassification {
  code: DesktopCliAgentErrorCode;
  message: string;
}

export interface LocalAgentTurnExecutionContext {
  activeWorkspaceRoot: string | null;
  classifyFailure: (
    runtime: DesktopCliAgentRuntimeDefinition,
    rawMessage: string,
    requestedModel?: string | null,
  ) => LocalAgentFailureClassification;
  emit: (event: DesktopCliAgentEvent) => void;
  environment: NodeJS.ProcessEnv;
  isCancelled: () => boolean;
  killProcessTree: (child: ChildProcess) => void;
  mcpConfigDir: string;
  mcpEndpoint: string;
  onActivity: () => void;
  redactSecrets: (value: string) => string;
  request: IDesktopCliAgentTurnRequest;
  resumeSessionId: string | null;
  runtime: DesktopCliAgentRuntimeDefinition;
  spawnProcess: LocalAgentSpawnProcess;
  systemPrompt: string;
  threadId: string;
  token: string;
  workspaceDir: string;
}

export interface LocalAgentTurnExecutionOutcome {
  failure: LocalAgentFailureClassification | null;
  mcpOutputs?: IDesktopCliAgentMcpOutput[];
  model?: string;
  sessionId: string | null;
  text: string;
  toolCalls: IDesktopCliAgentToolCall[];
  usage?: IDesktopCliAgentUsage;
}

export interface LocalAgentTurnExecutionHandle {
  cancel: (reason: 'cancelled' | 'timeout') => void;
  resultPromise: Promise<LocalAgentTurnExecutionOutcome>;
}

export interface LocalAgentProviderAdapter {
  readonly transport: DesktopLocalAgentTransport;
  executeTurn(
    context: LocalAgentTurnExecutionContext,
  ): Promise<LocalAgentTurnExecutionHandle>;
}

function summarizeValue(value: unknown): string {
  if (value === undefined || value === null) {
    return '';
  }

  const raw =
    typeof value === 'string'
      ? value
      : (() => {
          try {
            return JSON.stringify(value);
          } catch {
            return String(value);
          }
        })();

  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_SUMMARY_LENGTH) {
    return collapsed;
  }
  return `${collapsed.slice(0, MAX_SUMMARY_LENGTH - 1)}…`;
}

function stripMcpToolPrefix(name: string): string {
  return name.startsWith(GENFEED_MCP_TOOL_PREFIX)
    ? name.slice(GENFEED_MCP_TOOL_PREFIX.length)
    : name;
}

function readUpdateText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }

  if (isRecord(content)) {
    if (content.type === 'text' && typeof content.text === 'string') {
      return content.text;
    }
    if (typeof content.text === 'string') {
      return content.text;
    }
  }

  if (Array.isArray(content)) {
    return content.map(readUpdateText).filter(Boolean).join('');
  }

  return '';
}

function readAcpUsage(value: unknown): IDesktopCliAgentUsage | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const usage: IDesktopCliAgentUsage = {};
  if (typeof value.inputTokens === 'number') {
    usage.inputTokens = value.inputTokens;
  } else if (typeof value.input_tokens === 'number') {
    usage.inputTokens = value.input_tokens;
  }

  if (typeof value.outputTokens === 'number') {
    usage.outputTokens = value.outputTokens;
  } else if (typeof value.output_tokens === 'number') {
    usage.outputTokens = value.output_tokens;
  }

  if (typeof value.cachedInputTokens === 'number') {
    usage.cachedInputTokens = value.cachedInputTokens;
  } else if (typeof value.cached_input_tokens === 'number') {
    usage.cachedInputTokens = value.cached_input_tokens;
  }

  if (typeof value.costUsd === 'number') {
    usage.costUsd = value.costUsd;
  } else if (typeof value.cost_usd === 'number') {
    usage.costUsd = value.cost_usd;
  }

  return Object.keys(usage).length > 0 ? usage : undefined;
}

function inferMediaKind(url: string): 'audio' | 'image' | 'video' {
  if (VIDEO_URL_PATTERN.test(url)) {
    return 'video';
  }
  if (AUDIO_URL_PATTERN.test(url)) {
    return 'audio';
  }
  return 'image';
}

function parseJsonIfString(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return value;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

/**
 * Intercepts structured media and draft/post artifacts returned by completed
 * Genfeed MCP tools so local ACP turns render rich cards in the Outputs stage.
 */
function extractMcpOutputsFromToolResult(
  toolName: string,
  rawOutput: unknown,
): IDesktopCliAgentMcpOutput[] {
  const normalizedName = stripMcpToolPrefix(toolName);
  const parsed = parseJsonIfString(rawOutput);
  const record = isRecord(parsed)
    ? isRecord(parsed.data)
      ? parsed.data
      : parsed
    : null;
  if (!record) {
    return [];
  }

  const outputs: IDesktopCliAgentMcpOutput[] = [];
  const seenUrls = new Set<string>();
  const title =
    typeof record.title === 'string' && record.title.trim()
      ? record.title.trim()
      : undefined;
  const platform =
    typeof record.platform === 'string' && record.platform.trim()
      ? record.platform.trim()
      : undefined;
  const assetId =
    typeof record.assetId === 'string'
      ? record.assetId
      : typeof record.id === 'string'
        ? record.id
        : undefined;
  const thumbnailUrl =
    typeof record.thumbnailUrl === 'string' &&
    SAFE_OUTPUT_URL_PATTERN.test(record.thumbnailUrl)
      ? record.thumbnailUrl
      : undefined;

  const pushUrl = (
    url: unknown,
    kindOverride?: 'audio' | 'image' | 'video',
  ): void => {
    if (
      typeof url !== 'string' ||
      !SAFE_OUTPUT_URL_PATTERN.test(url) ||
      seenUrls.has(url)
    ) {
      return;
    }
    seenUrls.add(url);
    outputs.push({
      ...(assetId ? { assetId } : {}),
      kind: kindOverride ?? inferMediaKind(url),
      ...(platform ? { platform } : {}),
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      ...(title ? { title } : {}),
      toolName: normalizedName,
      url,
    });
  };

  pushUrl(record.imageUrl, 'image');
  pushUrl(record.videoUrl, 'video');
  pushUrl(record.audioUrl, 'audio');
  pushUrl(record.mediaUrl);
  pushUrl(record.url);

  if (Array.isArray(record.images)) {
    for (const item of record.images) {
      pushUrl(isRecord(item) ? item.url : item, 'image');
    }
  }
  if (Array.isArray(record.videos)) {
    for (const item of record.videos) {
      pushUrl(isRecord(item) ? item.url : item, 'video');
    }
  }
  if (Array.isArray(record.audio)) {
    for (const item of record.audio) {
      pushUrl(isRecord(item) ? item.url : item, 'audio');
    }
  }

  const threadSegments = Array.isArray(record.tweets)
    ? record.tweets
        .filter((segment): segment is string => typeof segment === 'string')
        .map((segment) => segment.trim())
        .filter(Boolean)
    : undefined;

  const textContent =
    typeof record.textContent === 'string' && record.textContent.trim()
      ? record.textContent.trim()
      : typeof record.postContent === 'string' && record.postContent.trim()
        ? record.postContent.trim()
        : undefined;

  if ((threadSegments && threadSegments.length > 0) || textContent) {
    outputs.push({
      ...(assetId ? { assetId } : {}),
      kind: 'text',
      ...(platform ? { platform } : {}),
      textContent: textContent ?? threadSegments?.[0],
      ...(threadSegments && threadSegments.length > 0
        ? { threadSegments }
        : {}),
      ...(title ? { title } : {}),
      toolName: normalizedName,
    });
  }

  return outputs;
}

function buildGenfeedAcpMcpServer(
  mcpEndpoint: string,
  token: string,
): AcpHttpMcpServerConfig {
  return {
    headers: [{ name: 'Authorization', value: `Bearer ${token}` }],
    name: GENFEED_MCP_SERVER_NAME,
    type: 'http',
    url: mcpEndpoint,
  };
}

function buildBinaryNotFoundFailure(
  runtime: DesktopCliAgentRuntimeDefinition,
  command: string,
): LocalAgentFailureClassification {
  return {
    code: 'binary-not-found',
    message: `${runtime.label} (\`${command}\`) was not found on this computer. Install it with \`${runtime.installCommand}\`, sign in with \`${runtime.loginCommand}\`, then restart Genfeed Desktop.`,
  };
}

interface AcpTurnState {
  accumulatedText: string;
  mcpOutputs: IDesktopCliAgentMcpOutput[];
  pooledSession: AcpPooledSession | null;
  resolvedModel?: string;
  resolvedUsage?: IDesktopCliAgentUsage;
  stopReason: 'cancelled' | 'timeout' | null;
  toolCallsById: Map<string, IDesktopCliAgentToolCall>;
}

function applyAcpSessionUpdate(
  state: AcpTurnState,
  context: LocalAgentTurnExecutionContext,
  params: AcpSessionUpdateParams,
): void {
  const update = params.update;
  if (!isRecord(update)) {
    return;
  }

  const updateKind =
    typeof update.sessionUpdate === 'string'
      ? update.sessionUpdate
      : typeof update.type === 'string'
        ? update.type
        : '';

  if (updateKind === 'agent_message_chunk' || updateKind === 'agent_message') {
    const delta = readUpdateText(update.content);
    if (delta) {
      state.accumulatedText += delta;
      context.emit({ text: delta, type: 'text-delta' });
    }
    return;
  }

  if (updateKind === 'tool_call') {
    const toolCallId =
      typeof update.toolCallId === 'string' && update.toolCallId.trim()
        ? update.toolCallId.trim()
        : `acp-tool-${state.toolCallsById.size + 1}`;
    const rawTitle =
      typeof update.title === 'string' && update.title.trim()
        ? update.title.trim()
        : typeof update.name === 'string' && update.name.trim()
          ? update.name.trim()
          : 'tool';
    const toolCall: IDesktopCliAgentToolCall = {
      argsSummary: context.redactSecrets(summarizeValue(update.rawInput)),
      id: toolCallId,
      name: stripMcpToolPrefix(rawTitle),
      status: 'running',
    };
    state.toolCallsById.set(toolCallId, toolCall);
    context.emit({ toolCall, type: 'tool-call-started' });
    return;
  }

  if (updateKind === 'tool_call_update') {
    applyAcpToolCallUpdate(state, context, update);
    return;
  }

  if (updateKind === 'usage_update') {
    const usage = readAcpUsage(update.usage ?? update);
    if (usage) {
      state.resolvedUsage = { ...state.resolvedUsage, ...usage };
      context.emit({ type: 'usage', usage: state.resolvedUsage });
    }
  }
}

function applyAcpToolCallUpdate(
  state: AcpTurnState,
  context: LocalAgentTurnExecutionContext,
  update: Record<string, unknown>,
): void {
  const toolCallId =
    typeof update.toolCallId === 'string' ? update.toolCallId.trim() : '';
  if (!toolCallId) {
    return;
  }

  const existing = state.toolCallsById.get(toolCallId) ?? {
    argsSummary: '',
    id: toolCallId,
    name: stripMcpToolPrefix(
      typeof update.title === 'string' && update.title.trim()
        ? update.title.trim()
        : 'tool',
    ),
    status: 'running' as const,
  };
  const rawStatus =
    typeof update.status === 'string' ? update.status.toLowerCase() : '';
  const nextStatus =
    rawStatus === 'completed' || rawStatus === 'succeeded'
      ? 'completed'
      : rawStatus === 'failed' || rawStatus === 'error'
        ? 'failed'
        : existing.status;

  const rawOutput = update.rawOutput ?? update.content;
  const outputSummary = context.redactSecrets(summarizeValue(rawOutput));
  const updated: IDesktopCliAgentToolCall = {
    ...existing,
    ...(nextStatus === 'failed'
      ? {
          error:
            outputSummary || existing.error || 'The tool call did not finish.',
        }
      : outputSummary
        ? { resultSummary: outputSummary }
        : {}),
    status: nextStatus,
  };
  state.toolCallsById.set(toolCallId, updated);

  if (nextStatus === 'completed') {
    state.mcpOutputs.push(
      ...extractMcpOutputsFromToolResult(updated.name, rawOutput),
    );
  }

  if (nextStatus === 'completed' || nextStatus === 'failed') {
    context.emit({ toolCall: updated, type: 'tool-call-finished' });
  }
}

function buildAcpOutcome(
  state: AcpTurnState,
  failure: LocalAgentFailureClassification | null,
  includeMcpOutputs = false,
): LocalAgentTurnExecutionOutcome {
  return {
    failure,
    ...(includeMcpOutputs && state.mcpOutputs.length > 0
      ? { mcpOutputs: state.mcpOutputs }
      : {}),
    model: state.resolvedModel,
    sessionId: state.pooledSession?.sessionId ?? null,
    text: state.accumulatedText,
    toolCalls: [...state.toolCallsById.values()],
    usage: state.resolvedUsage,
  };
}

function buildAcpStopFailure(
  stopReason: 'cancelled' | 'timeout',
  runtimeLabel: string,
): LocalAgentFailureClassification {
  return stopReason === 'cancelled'
    ? { code: 'cancelled', message: 'Stopped.' }
    : {
        code: 'timeout',
        message: `${runtimeLabel} did not finish in time and was stopped.`,
      };
}

function classifyAcpError(
  error: unknown,
  state: AcpTurnState,
  context: LocalAgentTurnExecutionContext,
  command: string,
): LocalAgentFailureClassification {
  if (state.stopReason === 'cancelled' || context.isCancelled()) {
    return buildAcpStopFailure('cancelled', context.runtime.label);
  }
  if (state.stopReason === 'timeout') {
    return buildAcpStopFailure('timeout', context.runtime.label);
  }
  if (error instanceof AcpProcessError && error.errnoCode === 'ENOENT') {
    return buildBinaryNotFoundFailure(context.runtime, command);
  }

  const rawErrorMessage =
    error instanceof AcpRpcError || error instanceof Error
      ? error.message
      : String(error);
  const stderrDetail = state.pooledSession?.client.getStderrTail().trim() ?? '';
  const combinedMessage = [rawErrorMessage, stderrDetail]
    .filter(Boolean)
    .join('\n');

  return context.classifyFailure(
    context.runtime,
    context.redactSecrets(combinedMessage),
    context.request.model,
  );
}

async function configureAcpSession(
  pooledSession: AcpPooledSession,
  request: IDesktopCliAgentTurnRequest,
): Promise<string | undefined> {
  let resolvedModel = request.model ?? pooledSession.modelId;

  if (request.model && request.model !== pooledSession.modelId) {
    await pooledSession.client.setSessionModel({
      modelId: request.model,
      sessionId: pooledSession.sessionId,
    });
    pooledSession.modelId = request.model;
    resolvedModel = request.model;
  }

  if (request.configValues) {
    for (const [configId, value] of Object.entries(request.configValues)) {
      if (configId && value) {
        try {
          await pooledSession.client.setConfigOption({
            configId,
            sessionId: pooledSession.sessionId,
            value,
          });
        } catch {
          // Non-fatal if a specific ACP provider does not support this config id.
        }
      }
    }
  }

  return resolvedModel;
}

/**
 * Runs turns over the Agent Client Protocol (ACP) JSON-RPC 2.0 stdio transport
 * using a warm per-thread session pool (`AcpSessionManager`) and workspace-scoped
 * hybrid permission broker (`AcpPermissionBroker`).
 */
export class AcpProviderAdapter implements LocalAgentProviderAdapter {
  readonly transport = 'acp' as const;

  constructor(
    private readonly sessionManager: AcpSessionManager,
    private readonly permissionBroker: AcpPermissionBroker,
  ) {}

  async executeTurn(
    context: LocalAgentTurnExecutionContext,
  ): Promise<LocalAgentTurnExecutionHandle> {
    const { request, runtime } = context;
    const command = runtime.acpCommand;
    const state: AcpTurnState = {
      accumulatedText: '',
      mcpOutputs: [],
      pooledSession: null,
      stopReason: null,
      toolCallsById: new Map(),
    };

    const cancel = (reason: 'cancelled' | 'timeout'): void => {
      state.stopReason ??= reason;
      this.permissionBroker.cancelTurnPermissions(request.turnId);
      if (state.pooledSession) {
        state.pooledSession.client.cancelSession(state.pooledSession.sessionId);
        this.sessionManager.releaseSession(state.pooledSession, false);
      }
    };

    const resultPromise = this.runAcpTurn(state, context, command);
    return { cancel, resultPromise };
  }

  private async runAcpTurn(
    state: AcpTurnState,
    context: LocalAgentTurnExecutionContext,
    command: string,
  ): Promise<LocalAgentTurnExecutionOutcome> {
    const { request, runtime } = context;
    let keepWarm = false;
    try {
      const pageContextPrompt = buildDesktopCliAgentPageContextPrompt(
        request.pageContext,
      );
      const combinedSystemPrompt = pageContextPrompt
        ? `${context.systemPrompt}\n\n${pageContextPrompt}`
        : context.systemPrompt;
      const effectiveCwd = context.activeWorkspaceRoot ?? context.workspaceDir;

      const acquired = await this.sessionManager.acquireSession({
        environment: context.environment,
        killProcessTree: context.killProcessTree,
        mcpServers: [
          buildGenfeedAcpMcpServer(context.mcpEndpoint, context.token),
        ],
        resumeSessionId: context.resumeSessionId,
        runtime,
        runtimeKey: request.runtimeKey,
        spawnProcess: context.spawnProcess,
        systemPrompt: combinedSystemPrompt,
        threadId: context.threadId,
        workspaceDir: effectiveCwd,
      });

      const pooledSession = acquired.session;
      state.pooledSession = pooledSession;
      pooledSession.client.setTurnHandlers({
        onActivity: context.onActivity,
        onPermissionRequest: (permissionParams) =>
          this.permissionBroker.requestPermission({
            emitRequest: (event) => context.emit(event),
            permissionParams,
            redactSecrets: context.redactSecrets,
            turnId: request.turnId,
            workspaceRoot: context.activeWorkspaceRoot,
          }),
        onSessionUpdate: (params) =>
          applyAcpSessionUpdate(state, context, params),
      });

      state.resolvedModel = await configureAcpSession(pooledSession, request);
      context.emit({
        ...(state.resolvedModel ? { model: state.resolvedModel } : {}),
        sessionId: pooledSession.sessionId,
        type: 'session',
      });

      const supportsAntigravitySystemPromptAppend =
        pooledSession.agentCapabilities?._meta?.antigravity?.systemPrompt
          ?.append === true;
      const shouldSkipSystemPrompt =
        supportsAntigravitySystemPromptAppend ||
        acquired.isReused ||
        pooledSession.wasResumed;
      const promptPrefix = shouldSkipSystemPrompt
        ? pageContextPrompt
        : combinedSystemPrompt;
      const promptText = promptPrefix
        ? `${promptPrefix}\n\n---\n\n${request.prompt}`
        : request.prompt;

      const promptResult = await pooledSession.client.prompt({
        prompt: [{ text: promptText, type: 'text' }],
        sessionId: pooledSession.sessionId,
      });

      const promptUsage = readAcpUsage(promptResult?.usage);
      if (promptUsage) {
        state.resolvedUsage = { ...state.resolvedUsage, ...promptUsage };
        context.emit({ type: 'usage', usage: state.resolvedUsage });
      }

      if (state.stopReason) {
        return buildAcpOutcome(
          state,
          buildAcpStopFailure(state.stopReason, runtime.label),
        );
      }

      keepWarm = true;
      return buildAcpOutcome(state, null, true);
    } catch (error) {
      return buildAcpOutcome(
        state,
        classifyAcpError(error, state, context, command),
      );
    } finally {
      this.permissionBroker.cancelTurnPermissions(request.turnId);
      if (state.pooledSession) {
        this.sessionManager.releaseSession(state.pooledSession, keepWarm);
      }
    }
  }
}

async function prepareStreamJsonInvocation(
  context: LocalAgentTurnExecutionContext,
): Promise<{
  args: string[];
  mcpConfig: ClaudeMcpConfigFile | null;
  stdinText: string;
}> {
  const { request, runtime } = context;
  const pageContextPrompt = buildDesktopCliAgentPageContextPrompt(
    request.pageContext,
  );

  if (runtime.provider === 'claude') {
    const mcpConfig = await writeClaudeMcpConfig({
      directory: context.mcpConfigDir,
      mcpEndpoint: context.mcpEndpoint,
      token: context.token,
      turnId: request.turnId,
    });
    const args = buildClaudeCliArgs({
      mcpConfigPath: mcpConfig.path,
      model: request.model,
      resumeSessionId: context.resumeSessionId,
      systemPrompt: pageContextPrompt
        ? `${context.systemPrompt}\n\n${pageContextPrompt}`
        : context.systemPrompt,
    });
    return { args, mcpConfig, stdinText: request.prompt };
  }

  context.environment[GENFEED_MCP_TOKEN_ENV_VAR] = context.token;
  const args = buildCodexCliArgs({
    mcpEndpoint: context.mcpEndpoint,
    model: request.model,
    resumeSessionId: context.resumeSessionId,
  });
  const instructions = context.resumeSessionId
    ? pageContextPrompt
    : [context.systemPrompt, pageContextPrompt].filter(Boolean).join('\n\n');
  const stdinText = instructions
    ? `${instructions}\n\n---\n\n${request.prompt}`
    : request.prompt;
  return { args, mcpConfig: null, stdinText };
}

function attachStreamJsonLifecycle(params: {
  child: ChildProcess;
  context: LocalAgentTurnExecutionContext;
  getStopReason: () => 'cancelled' | 'timeout' | null;
  mcpConfig: ClaudeMcpConfigFile | null;
  onSettled: () => void;
  provider: 'claude' | 'codex';
  stdinText: string;
}): Promise<LocalAgentTurnExecutionOutcome> {
  const {
    child,
    context,
    getStopReason,
    mcpConfig,
    onSettled,
    provider,
    stdinText,
  } = params;
  const { request, runtime } = context;
  const parser = createCliAgentStreamParser(provider);
  let parsedResult: CliAgentParsedResult | null = null;
  let model: string | undefined;
  let stdoutBuffer = '';
  let stderrTail = '';
  let isResolved = false;

  return new Promise<LocalAgentTurnExecutionOutcome>((resolve) => {
    const settle = async (
      explicitFailure: LocalAgentFailureClassification | null,
    ): Promise<void> => {
      if (isResolved) {
        return;
      }
      isResolved = true;
      onSettled();

      await mcpConfig?.cleanup().catch(() => undefined);

      const stopReason = getStopReason();
      let failure: LocalAgentFailureClassification | null = null;
      if (stopReason) {
        failure = buildAcpStopFailure(stopReason, runtime.label);
      } else if (explicitFailure) {
        failure = explicitFailure;
      } else if (!parsedResult || parsedResult.isError) {
        const rawMessage =
          parsedResult?.errorMessage ??
          parser.getLastError() ??
          stderrTail ??
          '';
        const exitCode = child.exitCode;
        failure = context.classifyFailure(
          runtime,
          context.redactSecrets(
            rawMessage.trim() ||
              (exitCode !== null
                ? `exited with code ${String(exitCode)}`
                : 'exited without a result'),
          ),
          request.model,
        );
      }

      resolve({
        failure,
        model,
        sessionId: parsedResult?.sessionId ?? parser.getSessionId(),
        text: parsedResult?.text || parser.getText(),
        toolCalls: parser.getToolCalls(),
        usage: parsedResult?.usage,
      });
    };

    const handleLine = (line: string): void => {
      if (isResolved) {
        return;
      }

      for (const event of parser.parseLine(line)) {
        if (event.type === 'result') {
          parsedResult = event.result;
          continue;
        }
        if (event.type === 'session' && event.model) {
          model = event.model;
        }
        context.emit(event);
      }
    };

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      context.onActivity();
      const buffer = stdoutBuffer + chunk;
      let cursor = 0;
      let newlineIndex = buffer.indexOf('\n', cursor);
      while (newlineIndex !== -1) {
        handleLine(buffer.slice(cursor, newlineIndex));
        cursor = newlineIndex + 1;
        newlineIndex = buffer.indexOf('\n', cursor);
      }
      stdoutBuffer = cursor === 0 ? buffer : buffer.slice(cursor);
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrTail = `${stderrTail}${chunk}`.slice(-STDERR_TAIL_BYTES);
      context.onActivity();
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        void settle(buildBinaryNotFoundFailure(runtime, runtime.command));
        return;
      }

      void settle({
        code: 'process-failed',
        message: `${runtime.label} could not start: ${context.redactSecrets(error.message)}`,
      });
    });

    child.on('close', () => {
      if (stdoutBuffer.trim()) {
        handleLine(stdoutBuffer);
        stdoutBuffer = '';
      }
      void settle(null);
    });

    child.stdin?.on('error', () => {
      // EPIPE when the CLI exits before reading stdin; `close` reports why.
    });
    child.stdin?.end(stdinText);
  });
}

/**
 * Fallback adapter wrapping the existing Claude Code (`claude -p --output-format stream-json`)
 * and Codex (`codex exec --json`) streaming CLIs behind the same unified
 * `LocalAgentProviderAdapter` interface when standalone ACP wrapper binaries
 * (`claude-agent-acp` / `codex-acp`) are not installed.
 */
export class StreamJsonCliProviderAdapter implements LocalAgentProviderAdapter {
  readonly transport = 'cli-stream' as const;

  async executeTurn(
    context: LocalAgentTurnExecutionContext,
  ): Promise<LocalAgentTurnExecutionHandle> {
    const { runtime } = context;
    if (runtime.provider !== 'claude' && runtime.provider !== 'codex') {
      throw new Error(
        `StreamJsonCliProviderAdapter does not support provider \`${runtime.provider}\`.`,
      );
    }

    const { args, mcpConfig, stdinText } =
      await prepareStreamJsonInvocation(context);

    if (context.isCancelled()) {
      await mcpConfig?.cleanup().catch(() => undefined);
      return {
        cancel: () => undefined,
        resultPromise: Promise.resolve({
          failure: { code: 'cancelled', message: 'Stopped.' },
          sessionId: null,
          text: '',
          toolCalls: [],
        }),
      };
    }

    let child: ChildProcess;
    try {
      child = context.spawnProcess(runtime.command, args, {
        cwd: context.workspaceDir,
        detached: process.platform !== 'win32',
        env: context.environment,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      await mcpConfig?.cleanup().catch(() => undefined);
      throw error;
    }

    let stopReason: 'cancelled' | 'timeout' | null = null;
    let isSettled = false;

    const cancel = (reason: 'cancelled' | 'timeout'): void => {
      if (isSettled) {
        return;
      }
      stopReason ??= reason;
      context.killProcessTree(child);
    };

    const resultPromise = attachStreamJsonLifecycle({
      child,
      context,
      getStopReason: () => stopReason,
      mcpConfig,
      onSettled: () => {
        isSettled = true;
      },
      provider: runtime.provider,
      stdinText,
    });

    return { cancel, resultPromise };
  }
}
