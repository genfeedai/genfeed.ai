import type { AgentExternalRuntimeKey } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  ContentSpecialistRole,
  DesktopLocalAgentTransport,
  IDesktopCliAgentProviderFeatures,
} from '@genfeedai/contracts/desktop';

export type ProviderSwitchStrategy =
  | 'configure-in-place'
  | 'handoff-context'
  | 'reuse-session';

export interface LocalProviderSwitchPlan {
  readonly handoffPrompt: string | null;
  readonly resumeSessionId: string | null;
  readonly strategy: ProviderSwitchStrategy;
}

/**
 * Resolves honest, capability-driven features for a local agent runtime so UI
 * controls and orchestration never branch on concrete provider names.
 */
export function resolveProviderFeatures(input: {
  platform?: NodeJS.Platform;
  runtimeKey: AgentExternalRuntimeKey;
  transport: DesktopLocalAgentTransport;
}): IDesktopCliAgentProviderFeatures {
  const platform = input.platform ?? process.platform;
  const isOsSandboxSupported = platform === 'darwin' || platform === 'linux';
  const isAcp = input.transport === 'acp';

  return {
    supportsApprovalPassthrough: isAcp,
    supportsFork: true,
    supportsModelSwitch: true,
    supportsPersistentSession: isAcp,
    supportsWorkspaceFolder:
      (input.runtimeKey === 'local/claude-cli' && isOsSandboxSupported) ||
      isAcp,
  };
}

/**
 * Decides how a thread moves from its previous provider/model binding to the
 * requested target without losing Genfeed thread identity.
 */
export function planProviderSwitch(input: {
  currentModel: string | null;
  currentRuntimeKey: string | null;
  currentSessionId: string | null;
  specialistRole?: ContentSpecialistRole | null;
  targetModel: string | null;
  targetRuntimeKey: AgentExternalRuntimeKey;
  threadId: string;
}): LocalProviderSwitchPlan {
  if (
    input.currentRuntimeKey === null ||
    input.currentRuntimeKey === input.targetRuntimeKey
  ) {
    const modelChanged =
      Boolean(input.targetModel) && input.targetModel !== input.currentModel;
    return {
      handoffPrompt: null,
      resumeSessionId: input.currentSessionId,
      strategy: modelChanged ? 'configure-in-place' : 'reuse-session',
    };
  }

  return {
    handoffPrompt: buildPortableContextHandoffPrompt({
      previousModel: input.currentModel,
      previousRuntimeKey: input.currentRuntimeKey,
      specialistRole: input.specialistRole,
      threadId: input.threadId,
    }),
    resumeSessionId: null,
    strategy: 'handoff-context',
  };
}

export function buildPortableContextHandoffPrompt(input: {
  previousModel: string | null;
  previousRuntimeKey: string;
  specialistRole?: ContentSpecialistRole | null;
  threadId: string;
}): string {
  const previousLabel = input.previousModel
    ? `${input.previousRuntimeKey} (${input.previousModel})`
    : input.previousRuntimeKey;
  const roleLine = input.specialistRole
    ? ` Active specialist role: ${input.specialistRole}.`
    : '';
  return [
    `Context handoff: this Genfeed thread (${input.threadId}) was previously handled by ${previousLabel} and has been switched to you mid-conversation.${roleLine}`,
    'Load the brand context and inspect recent thread deliverables or drafts through Genfeed MCP tools before continuing so there is zero repetition or drift.',
  ].join(' ');
}
