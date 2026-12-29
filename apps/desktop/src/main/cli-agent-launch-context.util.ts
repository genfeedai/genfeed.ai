import type {
  IDesktopCliAgentTurnRequest,
  IDesktopCloudAgentThread,
} from '@genfeedai/contracts/desktop';
import {
  buildPortableContextHandoffPrompt,
  getContentSpecialist,
  type LocalControlPlaneServer,
} from '@genfeedai/local-server';
import { buildDesktopCliAgentSystemPrompt } from './cli-agent-runtime.constants';
import {
  isCliAgentSessionCurrent,
  withThreadHistory,
} from './cli-agent-thread-history.util';
import type { DesktopCloudThreadMessage } from './cloud.service';
import { buildWorkspaceAgentPromptRule } from './workspace-agent.util';

/** Which CLI session a turn continues, and what the CLI is told. */
export function planCliAgentLaunchContext(input: {
  /** This computer. Null when the server predates holds. */
  deviceId: string | null;
  /** The saved conversation, oldest first. */
  messages: readonly DesktopCloudThreadMessage[];
  request: IDesktopCliAgentTurnRequest;
  runtimeLabel: string;
  switchPlan: ReturnType<LocalControlPlaneServer['planThreadProviderSwitch']>;
  thread: IDesktopCloudAgentThread;
  workspaceFolder: string | null;
}): { prompt: string; resumeSessionId: string | null; systemPrompt: string } {
  const { deviceId, messages, request, switchPlan, thread, workspaceFolder } =
    input;
  const previous = thread.externalRuntime;
  const cloudResumeSessionId =
    previous?.runtimeKey === request.runtimeKey ? previous.sessionId : null;
  // A CLI session exists only on the computer that made it, and this
  // computer's own one misses the turns made there since.
  const isFromOtherComputer = Boolean(
    deviceId && previous?.deviceId && previous.deviceId !== deviceId,
  );
  const knownSessionId =
    isFromOtherComputer || switchPlan.strategy === 'handoff-context'
      ? null
      : (switchPlan.resumeSessionId ?? cloudResumeSessionId);
  // A session that missed something starts over from the saved messages.
  const resumeSessionId =
    knownSessionId && isCliAgentSessionCurrent(messages, knownSessionId)
      ? knownSessionId
      : null;
  const prompt = resumeSessionId
    ? request.prompt
    : withThreadHistory(request.prompt, messages);
  const handoffPrompt =
    isFromOtherComputer && previous
      ? buildPortableContextHandoffPrompt({
          previousModel: null,
          previousRuntimeKey: previous.runtimeKey,
          threadId: thread.id,
        })
      : switchPlan.handoffPrompt;

  const systemPrompt = [
    buildDesktopCliAgentSystemPrompt({
      brandId: thread.brandId,
      organizationId: thread.organizationId,
      runtimeLabel: input.runtimeLabel,
      threadId: thread.id,
      ...(workspaceFolder
        ? {
            workspaceRule: buildWorkspaceAgentPromptRule({
              folder: workspaceFolder,
            }),
          }
        : {}),
    }),
    request.specialistRole
      ? getContentSpecialist(request.specialistRole).steeringPrompt
      : null,
    handoffPrompt,
  ]
    .filter((part): part is string => Boolean(part))
    .join('\n\n');
  return { prompt, resumeSessionId, systemPrompt };
}
