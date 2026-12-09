import type {
  DesktopCliAgentEvent,
  IDesktopCliAgentTurnEvent,
  IDesktopCliAgentTurnHandle,
  IDesktopCliAgentTurnRequest,
  IDesktopLocalDelegationRecord,
} from '@genfeedai/contracts/desktop';
import {
  getContentSpecialist,
  type LocalControlPlaneServer,
} from '@genfeedai/local-server';

interface StudioDelegationTurnRunner {
  cancelTurn(turnId: string): void;
  startTurn(
    rawRequest: IDesktopCliAgentTurnRequest,
    emit: (payload: IDesktopCliAgentTurnEvent) => void,
  ): Promise<IDesktopCliAgentTurnHandle>;
}

interface StudioDelegationRunnerOptions {
  cliAgentRuntime: StudioDelegationTurnRunner;
  localControlPlane: Pick<
    LocalControlPlaneServer,
    | 'appendEphemeralOutput'
    | 'onDelegationCancelled'
    | 'onDelegationRequested'
    | 'updateDelegationStatus'
  >;
  log?: (level: 'error' | 'info', message: string) => void;
}

const SAFE_TURN_ID_SEGMENT = /[^A-Za-z0-9_-]/g;

function buildDelegationTurnId(taskId: string): string {
  const sanitized = taskId.replace(SAFE_TURN_ID_SEGMENT, '').slice(0, 48);
  return `del_${sanitized || 'task'}`;
}

/**
 * Connects `LocalControlPlaneServer` specialist delegations (`/mcp/studio`
 * `delegate_content_task` or Desktop UI) to real isolated local CLI/ACP turns
 * in `DesktopCliAgentRuntimeService`, streaming live text into the ephemeral
 * output hub and propagating completion, failure, and cancellation back to
 * SQLite WAL.
 */
export class StudioDelegationRunnerService {
  private readonly activeTurnByTaskId = new Map<string, string>();
  private readonly unsubscribes: Array<() => void> = [];
  private isDisposed = false;

  constructor(private readonly options: StudioDelegationRunnerOptions) {
    this.unsubscribes.push(
      this.options.localControlPlane.onDelegationRequested((delegation) => {
        void this.executeDelegation(delegation);
      }),
      this.options.localControlPlane.onDelegationCancelled((delegation) => {
        this.cancelRunningDelegation(delegation.taskId);
      }),
    );
  }

  dispose(): void {
    this.isDisposed = true;
    for (const unsubscribe of this.unsubscribes) {
      unsubscribe();
    }
    this.unsubscribes.length = 0;
    for (const turnId of this.activeTurnByTaskId.values()) {
      this.options.cliAgentRuntime.cancelTurn(turnId);
    }
    this.activeTurnByTaskId.clear();
  }

  private cancelRunningDelegation(taskId: string): void {
    const turnId = this.activeTurnByTaskId.get(taskId);
    if (!turnId) {
      return;
    }
    this.activeTurnByTaskId.delete(taskId);
    this.options.cliAgentRuntime.cancelTurn(turnId);
  }

  private async executeDelegation(
    delegation: IDesktopLocalDelegationRecord,
  ): Promise<void> {
    if (this.isDisposed) {
      return;
    }
    const specialist = getContentSpecialist(delegation.role);
    const workspaceFolder = delegation.workspaceFolder?.trim() || null;
    if (specialist.requiresWorkspaceFolder && !workspaceFolder) {
      this.options.localControlPlane.updateDelegationStatus({
        status: 'failed',
        summary: `Specialist role "${delegation.role}" requires an approved workspaceFolder.`,
        taskId: delegation.taskId,
      });
      return;
    }

    const turnId = buildDelegationTurnId(delegation.taskId);
    this.activeTurnByTaskId.set(delegation.taskId, turnId);
    this.options.localControlPlane.updateDelegationStatus({
      status: 'working',
      taskId: delegation.taskId,
    });

    const workflowLine = delegation.workflowSlug
      ? `\n\nPreferred catalog workflow: ${delegation.workflowSlug}`
      : '';
    const prompt = `${delegation.title}\n\n${delegation.brief}${workflowLine}`;
    const request: IDesktopCliAgentTurnRequest = {
      ...(delegation.brandId ? { brandId: delegation.brandId } : {}),
      ...(delegation.model ? { model: delegation.model } : {}),
      prompt,
      runtimeKey: delegation.runtimeKey,
      specialistRole: delegation.role,
      threadId: null,
      turnId,
      ...(workspaceFolder ? { workspaceFolder } : {}),
    };

    try {
      const handle = await this.options.cliAgentRuntime.startTurn(
        request,
        (payload) => {
          this.handleDelegationEvent(delegation.taskId, turnId, payload.event);
        },
      );
      if (
        handle?.threadId &&
        this.activeTurnByTaskId.get(delegation.taskId) === turnId
      ) {
        this.options.localControlPlane.updateDelegationStatus({
          childThreadId: handle.threadId,
          status: 'working',
          taskId: delegation.taskId,
        });
      }
    } catch (error) {
      this.activeTurnByTaskId.delete(delegation.taskId);
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to launch specialist turn.';
      this.options.log?.(
        'error',
        `studio delegation failed to start task=${delegation.taskId}: ${message}`,
      );
      this.options.localControlPlane.updateDelegationStatus({
        status: 'failed',
        summary: message.slice(0, 400),
        taskId: delegation.taskId,
      });
    }
  }

  private handleDelegationEvent(
    taskId: string,
    turnId: string,
    event: DesktopCliAgentEvent,
  ): void {
    if (event.type === 'text-delta' && event.text) {
      this.options.localControlPlane.appendEphemeralOutput(
        turnId,
        event.text,
        'stdout',
      );
      return;
    }

    if (event.type === 'completed') {
      this.activeTurnByTaskId.delete(taskId);
      const summary = event.text.trim().slice(0, 400) || 'Completed.';
      this.options.localControlPlane.updateDelegationStatus({
        status: 'completed',
        summary,
        taskId,
      });
      return;
    }

    if (event.type === 'error') {
      this.activeTurnByTaskId.delete(taskId);
      this.options.localControlPlane.updateDelegationStatus({
        status: event.code === 'cancelled' ? 'cancelled' : 'failed',
        summary: event.message.slice(0, 400),
        taskId,
      });
    }
  }
}
