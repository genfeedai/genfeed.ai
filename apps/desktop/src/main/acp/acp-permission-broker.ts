import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopCliAgentPermissionOutcome,
  IDesktopCliAgentPermissionOption,
  IDesktopCliAgentPermissionRequestEvent,
  IDesktopCliAgentPermissionResponse,
} from '@genfeedai/contracts/desktop';
import { DESKTOP_BROWSER_PERMISSION_KIND } from '@genfeedai/contracts/desktop';
import type {
  AcpPermissionOption,
  AcpRequestPermissionParams,
  AcpRequestPermissionResult,
} from './acp-protocol.types';
import { isGenfeedMcpToolId, readToolIdFromMeta } from './acp-tool-attribution';

const DEFAULT_PERMISSION_TIMEOUT_MS = 5 * 60_000;
const WHITESPACE_SPLIT_PATTERN = /\s+/;
const SHELL_METACHAR_PATTERN = /[;&|><`\r\n]|\$\(/;
const NON_ALLOWLISTABLE_SHELL_BINARIES = new Set([
  'bash',
  'cmd',
  'cmd.exe',
  'csh',
  'dash',
  'fish',
  'ksh',
  'osascript',
  'powershell',
  'powershell.exe',
  'pwsh',
  'sh',
  'tcsh',
  'zsh',
]);
const NON_MCP_LOCAL_KINDS = new Set([
  'create',
  'delete',
  'edit',
  'execute',
  'move',
  'read',
  'write',
]);
const FILE_OPERATION_KINDS = new Set([
  'create',
  'delete',
  'edit',
  'glob',
  'grep',
  'list',
  'move',
  'read',
  'search',
  'write',
]);
const WORKSPACE_SAFE_KINDS = new Set([
  'create',
  'edit',
  'glob',
  'grep',
  'list',
  'read',
  'search',
  'write',
]);
const PATH_FIELD_KEYS = [
  'absolutePath',
  'destination',
  'dir',
  'directory',
  'file',
  'filePath',
  'file_path',
  'path',
  'targetPath',
  'target_path',
] as const;

interface PendingPermissionRequest {
  options: readonly AcpPermissionOption[];
  resolve: (result: AcpRequestPermissionResult) => void;
  timer: NodeJS.Timeout | null;
  turnId: string;
  workspaceAllowKey: string | null;
}

function findOptionByKinds(
  options: readonly AcpPermissionOption[],
  kinds: readonly string[],
): AcpPermissionOption | undefined {
  for (const kind of kinds) {
    const match = options.find((option) => option.kind === kind);
    if (match) {
      return match;
    }
  }
  return undefined;
}

function selectAllow(
  options: readonly AcpPermissionOption[],
  preferredOptionId?: string,
): AcpRequestPermissionResult {
  if (preferredOptionId) {
    const exact = options.find(
      (option) => option.optionId === preferredOptionId,
    );
    const isAllowedKind =
      exact &&
      exact.kind !== 'reject_once' &&
      exact.kind !== 'reject_always' &&
      exact.kind !== 'allow_always';
    if (isAllowedKind) {
      return { outcome: { optionId: exact.optionId, outcome: 'selected' } };
    }
  }
  const allow = findOptionByKinds(options, ['allow_once']);
  if (allow) {
    return { outcome: { optionId: allow.optionId, outcome: 'selected' } };
  }
  return { outcome: { outcome: 'cancelled' } };
}

function selectReject(
  options: readonly AcpPermissionOption[],
  preferredOptionId?: string,
): AcpRequestPermissionResult {
  if (preferredOptionId) {
    const exact = options.find(
      (option) => option.optionId === preferredOptionId,
    );
    if (
      exact &&
      (exact.kind === 'reject_once' || exact.kind === 'reject_always')
    ) {
      return { outcome: { optionId: exact.optionId, outcome: 'selected' } };
    }
  }
  const reject = findOptionByKinds(options, ['reject_once', 'reject_always']);
  if (reject) {
    return { outcome: { optionId: reject.optionId, outcome: 'selected' } };
  }
  return { outcome: { outcome: 'cancelled' } };
}

export function isGenfeedMcpToolCall(
  toolCall: AcpRequestPermissionParams['toolCall'],
): boolean {
  if (!toolCall) {
    return false;
  }

  const normalizedKind = (toolCall.kind ?? '').trim().toLowerCase();
  if (NON_MCP_LOCAL_KINDS.has(normalizedKind)) {
    return false;
  }

  // The display title is untrusted text; only the adapter-reported tool id
  // identifies the MCP server a call targets.
  return isGenfeedMcpToolId(readToolIdFromMeta(toolCall._meta));
}

function resolveCanonicalPath(targetPath: string): string | null {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    // Target may not exist yet (e.g. writing a new file). Walk up to the nearest
    // existing ancestor so symlinks on parent directories are still resolved,
    // failing closed if any unresolved component is a dangling symlink.
    const parsed = path.resolve(targetPath);
    const trailingSegments: string[] = [];
    let cursor = parsed;

    while (true) {
      try {
        if (fs.lstatSync(cursor).isSymbolicLink()) {
          return null;
        }
      } catch {
        // Component does not exist on disk yet; keep walking up.
      }
      const parent = path.dirname(cursor);
      trailingSegments.unshift(path.basename(cursor));
      if (parent === cursor) {
        return null;
      }
      cursor = parent;
      try {
        const realParent = fs.realpathSync(cursor);
        return path.join(realParent, ...trailingSegments);
      } catch {
        // Keep walking up.
      }
    }
  }
}

/**
 * True strictly when `candidatePath` (resolved relative to `workspaceRoot` if
 * relative) lies inside `workspaceRoot` after symlink resolution.
 */
export function isPathInsideWorkspace(
  workspaceRoot: string | null | undefined,
  candidatePath: string,
): boolean {
  if (!workspaceRoot || !candidatePath.trim()) {
    return false;
  }

  const canonicalRoot = resolveCanonicalPath(workspaceRoot);
  if (!canonicalRoot) {
    return false;
  }

  const resolvedCandidate = path.isAbsolute(candidatePath)
    ? candidatePath
    : path.resolve(canonicalRoot, candidatePath);
  const canonicalCandidate = resolveCanonicalPath(resolvedCandidate);
  if (!canonicalCandidate) {
    return false;
  }

  const relative = path.relative(canonicalRoot, canonicalCandidate);
  return (
    relative === '' ||
    (!relative.startsWith('..') && !path.isAbsolute(relative))
  );
}

function extractCandidatePaths(rawInput: unknown): string[] {
  if (!isRecord(rawInput)) {
    return [];
  }

  const paths: string[] = [];
  for (const key of PATH_FIELD_KEYS) {
    const val = rawInput[key];
    if (typeof val === 'string' && val.trim()) {
      paths.push(val.trim());
    }
  }
  return paths;
}

function extractRawCommandText(
  toolCall: AcpRequestPermissionParams['toolCall'],
): string | undefined {
  if (!toolCall) {
    return undefined;
  }

  if (isRecord(toolCall.rawInput)) {
    for (const key of ['command', 'cmd', 'commandLine', 'script'] as const) {
      const value = toolCall.rawInput[key];
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
    const paths = extractCandidatePaths(toolCall.rawInput);
    if (paths.length > 0) {
      return paths.join(', ');
    }
  }

  return toolCall.title?.trim() || undefined;
}

function extractCommandPreview(
  toolCall: AcpRequestPermissionParams['toolCall'],
): string | undefined {
  const full = extractRawCommandText(toolCall);
  // The text about to be sent is what the user approves, so it is shown whole.
  return toolCall?.kind === DESKTOP_BROWSER_PERMISSION_KIND
    ? full
    : full?.slice(0, 300);
}

function extractWorkspaceAllowKey(
  workspaceRoot: string | null | undefined,
  toolCall: AcpRequestPermissionParams['toolCall'],
): string | null {
  if (!workspaceRoot || !toolCall) {
    return null;
  }

  const canonicalRoot = resolveCanonicalPath(workspaceRoot);
  if (!canonicalRoot) {
    return null;
  }

  // Never allow workspace-scoped grants to apply to out-of-workspace file paths.
  const candidatePaths = extractCandidatePaths(toolCall.rawInput);
  if (
    candidatePaths.length > 0 &&
    !candidatePaths.every((candidate) =>
      isPathInsideWorkspace(canonicalRoot, candidate),
    )
  ) {
    return null;
  }

  const normalizedKind = (toolCall.kind ?? 'other').trim().toLowerCase();
  // A file operation must name a path we can prove is inside the workspace, or a
  // grant keyed by title could later cover a call that targets any file.
  if (FILE_OPERATION_KINDS.has(normalizedKind) && candidatePaths.length === 0) {
    return null;
  }
  const fullCommand = extractRawCommandText(toolCall) ?? '';
  if (SHELL_METACHAR_PATTERN.test(fullCommand)) {
    return null;
  }

  const firstToken =
    fullCommand.split(WHITESPACE_SPLIT_PATTERN)[0]?.trim() ?? '';
  const binaryName = firstToken ? path.basename(firstToken).toLowerCase() : '';
  if (binaryName && NON_ALLOWLISTABLE_SHELL_BINARIES.has(binaryName)) {
    return null;
  }

  if (!binaryName) {
    return `${canonicalRoot}::${normalizedKind}::${(toolCall.title ?? '').trim().toLowerCase()}`;
  }
  return `${canonicalRoot}::${normalizedKind}::${binaryName}`;
}

/** A request waiting for an answer, with its text as the agent gave it. */
export interface AcpPermissionPrompt {
  /** False when the agent offers no way to allow just this one call. */
  canAllowOnce: boolean;
  command: string | null;
  kind: string;
  redactSecrets: (value: string) => string;
  requestId: string;
  threadId: string;
  title: string;
  turnId: string;
  workspaceRoot: string | null;
}

export interface AcpPermissionBrokerOptions {
  /** Called before the request is shown at this computer. */
  onOpened?: (prompt: AcpPermissionPrompt) => void;
  /** Called once for each opened request: answered, timed out or cancelled. */
  onSettled?: (requestId: string) => void;
  permissionTimeoutMs?: number;
}

/**
 * Workspace-scoped hybrid permission broker for local ACP turns:
 * 1. `genfeed` MCP tool calls, identified by the adapter-reported tool id rather
 *    than the display title -> auto-allowed.
 * 2. Read/write/edit operations strictly inside the active Desktop workspace -> auto-allowed.
 * 3. Shell commands (`execute`), deletes, or out-of-workspace paths -> pauses and
 *    emits an interactive `permission-request` event to the renderer for user approval.
 */
export class AcpPermissionBroker {
  private readonly pending = new Map<string, PendingPermissionRequest>();
  private readonly workspaceAllowlist = new Set<string>();
  private readonly permissionTimeoutMs: number;

  constructor(private readonly options: AcpPermissionBrokerOptions = {}) {
    this.permissionTimeoutMs =
      options.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS;
  }

  async requestPermission(params: {
    emitRequest: (event: IDesktopCliAgentPermissionRequestEvent) => void;
    permissionParams: AcpRequestPermissionParams;
    redactSecrets: (value: string) => string;
    /** Withdraws the request when it fires. */
    signal?: AbortSignal;
    threadId: string;
    /** How long this one request waits, when not the usual time. */
    timeoutMs?: number;
    turnId: string;
    workspaceRoot: string | null;
  }): Promise<AcpRequestPermissionResult> {
    const {
      emitRequest,
      permissionParams,
      redactSecrets,
      signal,
      threadId,
      timeoutMs = this.permissionTimeoutMs,
      turnId,
      workspaceRoot,
    } = params;
    if (signal?.aborted) return { outcome: { outcome: 'cancelled' } };
    const options = Array.isArray(permissionParams.options)
      ? permissionParams.options
      : [];
    const toolCall = permissionParams.toolCall;

    // 1. Always auto-allow Genfeed MCP tool calls
    if (isGenfeedMcpToolCall(toolCall)) {
      return selectAllow(options);
    }

    // 2. Auto-allow file reads/writes strictly inside the active workspace root
    const normalizedKind = (toolCall?.kind ?? '').trim().toLowerCase();
    if (workspaceRoot && WORKSPACE_SAFE_KINDS.has(normalizedKind)) {
      const candidatePaths = extractCandidatePaths(toolCall?.rawInput);
      if (
        candidatePaths.length > 0 &&
        candidatePaths.every((candidate) =>
          isPathInsideWorkspace(workspaceRoot, candidate),
        )
      ) {
        return selectAllow(options);
      }
    }

    // 3. Check per-workspace "always allow in workspace" allowlist
    const workspaceAllowKey = extractWorkspaceAllowKey(workspaceRoot, toolCall);
    if (workspaceAllowKey && this.workspaceAllowlist.has(workspaceAllowKey)) {
      return selectAllow(options);
    }

    // 4. Pause turn and prompt the user interactively in chat
    const requestId = `perm_${crypto.randomBytes(8).toString('hex')}`;
    const commandPreview = extractCommandPreview(toolCall);
    const uiOptions: IDesktopCliAgentPermissionOption[] = options.map(
      (option) => ({
        id: option.optionId,
        kind: option.kind ?? 'other',
        label: option.name ?? option.optionId,
      }),
    );

    return new Promise<AcpRequestPermissionResult>((resolve) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(requestId);
              this.options.onSettled?.(requestId);
              resolve(selectReject(options));
            }, timeoutMs)
          : null;
      timer?.unref();
      signal?.addEventListener('abort', () => this.cancel(requestId), {
        once: true,
      });

      this.pending.set(requestId, {
        options,
        resolve,
        timer,
        turnId,
        workspaceAllowKey,
      });

      const title = toolCall?.title?.trim() || 'Local tool permission';
      this.options.onOpened?.({
        canAllowOnce: selectAllow(options).outcome.outcome === 'selected',
        command: extractRawCommandText(toolCall) ?? null,
        kind: normalizedKind || 'other',
        redactSecrets,
        requestId,
        threadId,
        title,
        turnId,
        workspaceRoot,
      });

      emitRequest({
        ...(commandPreview
          ? { commandPreview: redactSecrets(commandPreview) }
          : {}),
        kind: normalizedKind || 'other',
        options: uiOptions,
        requestId,
        title: redactSecrets(title),
        type: 'permission-request',
      });
    });
  }

  respond(
    response: IDesktopCliAgentPermissionResponse,
  ): DesktopCliAgentPermissionOutcome {
    const entry = this.pending.get(response.requestId);
    if (!entry || entry.turnId !== response.turnId) {
      return 'expired';
    }

    this.pending.delete(response.requestId);
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
    this.options.onSettled?.(response.requestId);

    if (response.decision === 'deny') {
      entry.resolve(selectReject(entry.options, response.optionId));
      return 'denied';
    }

    // Keep Desktop's workspace broker as the policy authority: never hand the
    // child agent a global `allow_always` option, and only store a workspace
    // grant when the current request actually selected an eligible allow option.
    const result = selectAllow(entry.options, response.optionId);
    entry.resolve(result);
    if (result.outcome.outcome !== 'selected') {
      return 'cancelled';
    }
    if (
      response.decision === 'allow-always-workspace' &&
      entry.workspaceAllowKey
    ) {
      this.workspaceAllowlist.add(entry.workspaceAllowKey);
      return 'allowed-workspace';
    }
    return 'allowed-once';
  }

  cancelTurnPermissions(turnId: string): void {
    for (const [requestId, entry] of this.pending.entries()) {
      if (entry.turnId === turnId) this.cancel(requestId);
    }
  }

  private cancel(requestId: string): void {
    const entry = this.pending.get(requestId);
    if (!entry) return;
    this.pending.delete(requestId);
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
    this.options.onSettled?.(requestId);
    entry.resolve({ outcome: { outcome: 'cancelled' } });
  }

  disposeAll(): void {
    for (const requestId of this.pending.keys()) this.cancel(requestId);
    this.workspaceAllowlist.clear();
  }
}
