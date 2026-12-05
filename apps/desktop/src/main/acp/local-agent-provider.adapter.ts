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

export interface LocalAgentFailureClassification {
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
export function extractMcpOutputsFromToolResult(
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

    let stopReason: 'cancelled' | 'timeout' | null = null;
    let pooledSession: AcpPooledSession | null = null;
    let accumulatedText = '';
    let resolvedModel: string | undefined;
    let resolvedUsage: IDesktopCliAgentUsage | undefined;
    const toolCallsById = new Map<string, IDesktopCliAgentToolCall>();
    const mcpOutputs: IDesktopCliAgentMcpOutput[] = [];

    const handleSessionUpdate = (params: AcpSessionUpdateParams): void => {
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

      if (
        updateKind === 'agent_message_chunk' ||
        updateKind === 'agent_message'
      ) {
        const delta = readUpdateText(update.content);
        if (delta) {
          accumulatedText += delta;
          context.emit({ text: delta, type: 'text-delta' });
        }
        return;
      }

      if (updateKind === 'tool_call') {
        const toolCallId =
          typeof update.toolCallId === 'string' && update.toolCallId.trim()
            ? update.toolCallId.trim()
            : `acp-tool-${toolCallsById.size + 1}`;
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
        toolCallsById.set(toolCallId, toolCall);
        context.emit({ toolCall, type: 'tool-call-started' });
        return;
      }

      if (updateKind === 'tool_call_update') {
        const toolCallId =
          typeof update.toolCallId === 'string' ? update.toolCallId.trim() : '';
        if (!toolCallId) {
          return;
        }

        const existing = toolCallsById.get(toolCallId) ?? {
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
                  outputSummary ||
                  existing.error ||
                  'The tool call did not finish.',
              }
            : outputSummary
              ? { resultSummary: outputSummary }
              : {}),
          status: nextStatus,
        };
        toolCallsById.set(toolCallId, updated);

        if (nextStatus === 'completed') {
          mcpOutputs.push(
            ...extractMcpOutputsFromToolResult(updated.name, rawOutput),
          );
        }

        if (nextStatus === 'completed' || nextStatus === 'failed') {
          context.emit({ toolCall: updated, type: 'tool-call-finished' });
        }
        return;
      }

      if (updateKind === 'usage_update') {
        const usage = readAcpUsage(update.usage ?? update);
        if (usage) {
          resolvedUsage = { ...resolvedUsage, ...usage };
          context.emit({ type: 'usage', usage: resolvedUsage });
        }
      }
    };

    const cancel = (reason: 'cancelled' | 'timeout'): void => {
      stopReason ??= reason;
      this.permissionBroker.cancelTurnPermissions(request.turnId);
      if (pooledSession) {
        pooledSession.client.cancelSession(pooledSession.sessionId);
        this.sessionManager.releaseSession(pooledSession, false);
      }
    };

    const resultPromise =
      (async (): Promise<LocalAgentTurnExecutionOutcome> => {
        let keepWarm = false;
        try {
          const pageContextPrompt = buildDesktopCliAgentPageContextPrompt(
            request.pageContext,
          );
          const combinedSystemPrompt = pageContextPrompt
            ? `${context.systemPrompt}\n\n${pageContextPrompt}`
            : context.systemPrompt;
          const effectiveCwd =
            context.activeWorkspaceRoot ?? context.workspaceDir;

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

          pooledSession = acquired.session;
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
            onSessionUpdate: handleSessionUpdate,
          });

          resolvedModel = request.model ?? pooledSession.modelId;

          if (request.model && request.model !== pooledSession.modelId) {
            await pooledSession.client.setSessionModel({
              modelId: request.model,
              sessionId: pooledSession.sessionId,
            });
            pooledSession.modelId = request.model;
            resolvedModel = request.model;
          }

          if (request.configValues) {
            for (const [configId, value] of Object.entries(
              request.configValues,
            )) {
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

          context.emit({
            ...(resolvedModel ? { model: resolvedModel } : {}),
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
            resolvedUsage = { ...resolvedUsage, ...promptUsage };
            context.emit({ type: 'usage', usage: resolvedUsage });
          }

          if (stopReason === 'cancelled') {
            return {
              failure: { code: 'cancelled', message: 'Stopped.' },
              model: resolvedModel,
              sessionId: pooledSession.sessionId,
              text: accumulatedText,
              toolCalls: [...toolCallsById.values()],
              usage: resolvedUsage,
            };
          }

          if (stopReason === 'timeout') {
            return {
              failure: {
                code: 'timeout',
                message: `${runtime.label} did not finish in time and was stopped.`,
              },
              model: resolvedModel,
              sessionId: pooledSession.sessionId,
              text: accumulatedText,
              toolCalls: [...toolCallsById.values()],
              usage: resolvedUsage,
            };
          }

          keepWarm = true;
          return {
            failure: null,
            ...(mcpOutputs.length > 0 ? { mcpOutputs } : {}),
            model: resolvedModel,
            sessionId: pooledSession.sessionId,
            text: accumulatedText,
            toolCalls: [...toolCallsById.values()],
            usage: resolvedUsage,
          };
        } catch (error) {
          if (stopReason === 'cancelled' || context.isCancelled()) {
            return {
              failure: { code: 'cancelled', message: 'Stopped.' },
              model: resolvedModel,
              sessionId: pooledSession?.sessionId ?? null,
              text: accumulatedText,
              toolCalls: [...toolCallsById.values()],
              usage: resolvedUsage,
            };
          }

          if (stopReason === 'timeout') {
            return {
              failure: {
                code: 'timeout',
                message: `${runtime.label} did not finish in time and was stopped.`,
              },
              model: resolvedModel,
              sessionId: pooledSession?.sessionId ?? null,
              text: accumulatedText,
              toolCalls: [...toolCallsById.values()],
              usage: resolvedUsage,
            };
          }

          if (
            error instanceof AcpProcessError &&
            error.errnoCode === 'ENOENT'
          ) {
            return {
              failure: buildBinaryNotFoundFailure(runtime, command),
              model: resolvedModel,
              sessionId: pooledSession?.sessionId ?? null,
              text: accumulatedText,
              toolCalls: [...toolCallsById.values()],
              usage: resolvedUsage,
            };
          }

          const rawErrorMessage =
            error instanceof AcpRpcError || error instanceof Error
              ? error.message
              : String(error);
          const stderrDetail =
            pooledSession?.client.getStderrTail().trim() ?? '';
          const combinedMessage = [rawErrorMessage, stderrDetail]
            .filter(Boolean)
            .join('\n');

          return {
            failure: context.classifyFailure(
              runtime,
              context.redactSecrets(combinedMessage),
              request.model,
            ),
            model: resolvedModel,
            sessionId: pooledSession?.sessionId ?? null,
            text: accumulatedText,
            toolCalls: [...toolCallsById.values()],
            usage: resolvedUsage,
          };
        } finally {
          this.permissionBroker.cancelTurnPermissions(request.turnId);
          if (pooledSession) {
            this.sessionManager.releaseSession(pooledSession, keepWarm);
          }
        }
      })();

    return { cancel, resultPromise };
  }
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
    const { request, runtime } = context;
    if (runtime.provider !== 'claude' && runtime.provider !== 'codex') {
      throw new Error(
        `StreamJsonCliProviderAdapter does not support provider \`${runtime.provider}\`.`,
      );
    }

    const pageContextPrompt = buildDesktopCliAgentPageContextPrompt(
      request.pageContext,
    );
    let mcpConfig: ClaudeMcpConfigFile | null = null;
    let args: string[];
    let stdinText: string;

    if (runtime.provider === 'claude') {
      mcpConfig = await writeClaudeMcpConfig({
        directory: context.mcpConfigDir,
        mcpEndpoint: context.mcpEndpoint,
        token: context.token,
        turnId: request.turnId,
      });
      args = buildClaudeCliArgs({
        mcpConfigPath: mcpConfig.path,
        model: request.model,
        resumeSessionId: context.resumeSessionId,
        systemPrompt: pageContextPrompt
          ? `${context.systemPrompt}\n\n${pageContextPrompt}`
          : context.systemPrompt,
      });
      stdinText = request.prompt;
    } else {
      context.environment[GENFEED_MCP_TOKEN_ENV_VAR] = context.token;
      args = buildCodexCliArgs({
        mcpEndpoint: context.mcpEndpoint,
        model: request.model,
        resumeSessionId: context.resumeSessionId,
      });
      const instructions = context.resumeSessionId
        ? pageContextPrompt
        : [context.systemPrompt, pageContextPrompt]
            .filter(Boolean)
            .join('\n\n');
      stdinText = instructions
        ? `${instructions}\n\n---\n\n${request.prompt}`
        : request.prompt;
    }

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

    const parser = createCliAgentStreamParser(runtime.provider);
    let stopReason: 'cancelled' | 'timeout' | null = null;
    let parsedResult: CliAgentParsedResult | null = null;
    let model: string | undefined;
    let stdoutBuffer = '';
    let stderrTail = '';
    let isResolved = false;

    const cancel = (reason: 'cancelled' | 'timeout'): void => {
      if (isResolved) {
        return;
      }
      stopReason ??= reason;
      context.killProcessTree(child);
    };

    const resultPromise = new Promise<LocalAgentTurnExecutionOutcome>(
      (resolve) => {
        const settle = async (
          explicitFailure: LocalAgentFailureClassification | null,
        ): Promise<void> => {
          if (isResolved) {
            return;
          }
          isResolved = true;

          await mcpConfig?.cleanup().catch(() => undefined);

          let failure: LocalAgentFailureClassification | null = null;
          if (stopReason === 'cancelled') {
            failure = { code: 'cancelled', message: 'Stopped.' };
          } else if (stopReason === 'timeout') {
            failure = {
              code: 'timeout',
              message: `${runtime.label} did not finish in time and was stopped.`,
            };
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
            const line = buffer.slice(cursor, newlineIndex);
            cursor = newlineIndex + 1;
            handleLine(line);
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
      },
    );

    return { cancel, resultPromise };
  }
}
