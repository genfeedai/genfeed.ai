import {
  AGENT_DEVICE_REMOVED_CODE,
  AGENT_THREAD_ON_OTHER_COMPUTER_CODE,
  AGENT_TURN_CLAIM_RENEW_MS,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  IAgentLocalTurnHold,
  IAgentLocalTurnStartInput,
  IAgentLocalTurnState,
} from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import { DesktopCliAgentRequestError } from './cli-agent-runtime-request.util';
import { DesktopCloudResponseError } from './cloud.service';
import type { DesktopDevice } from './desktop-device.service';

export interface CliAgentTurnStartClient {
  /** Null when the server predates holds. */
  startLocalTurn(
    threadId: string,
    input: IAgentLocalTurnStartInput,
  ): Promise<IAgentLocalTurnHold | null>;
}

export interface CliAgentTurnHoldClient {
  releaseLocalTurn(
    threadId: string,
    turnId: string,
    fence: number,
  ): Promise<void>;
  renewLocalTurn(
    threadId: string,
    turnId: string,
    fence: number,
  ): Promise<IAgentLocalTurnState>;
}

/**
 * This computer's hold on a thread while a turn runs. It renews on a timer. A
 * failed request is made up by the next one. The turn ends when an answer says
 * that the hold is gone (the member moved the thread) or that the member
 * pressed Stop on another client.
 */
export class CliAgentTurnHold {
  /** The running turn ends the hold from here on, not the launch. */
  isHandedOver = false;
  private hasEnded = false;
  private endTurn: (() => void) | null = null;
  private timer: NodeJS.Timeout | null;

  constructor(
    private readonly client: CliAgentTurnHoldClient,
    private readonly threadId: string,
    private readonly turnId: string,
    private readonly hold: IAgentLocalTurnHold,
    renewMs = AGENT_TURN_CLAIM_RENEW_MS,
  ) {
    this.timer = setInterval(() => void this.renew(), renewMs);
  }

  get deviceId(): string {
    return this.hold.deviceId;
  }

  get fence(): number {
    return this.hold.fence;
  }

  /** Stops renewing. Saving the turn, or time, ends the hold on the server. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Gives the thread back when nothing was saved. Otherwise it runs out. */
  async release(): Promise<void> {
    this.stop();
    await this.client
      .releaseLocalTurn(this.threadId, this.turnId, this.hold.fence)
      .catch(() => undefined);
  }

  /** Runs once when the turn has to end, at once if that already happened. */
  onEnd(endTurn: () => void): void {
    this.endTurn = endTurn;
    if (this.hasEnded) endTurn();
  }

  /** Acts on what the server said about this turn. */
  apply(state: IAgentLocalTurnState): void {
    // Saving a stopped turn still needs its hold, so only a lost one stops here.
    if (!state.isHeld) this.stop();
    if ((state.isHeld && !state.isStopRequested) || this.hasEnded) return;
    this.hasEnded = true;
    this.endTurn?.();
  }

  private async renew(): Promise<void> {
    const state = await this.client
      .renewLocalTurn(this.threadId, this.turnId, this.hold.fence)
      .catch(() => null);
    if (state && this.timer) this.apply(state);
  }
}

/**
 * Makes this computer the one place the thread runs, for this turn. When
 * another computer owns the thread, the member decides whether it moves here.
 * Null when the server predates holds.
 */
export async function holdCliAgentThread(
  options: {
    cloud: CliAgentTurnHoldClient & CliAgentTurnStartClient;
    /** Without it a thread of another computer stays there. */
    confirmContinueHere?: () => Promise<boolean>;
    getDevice: () => Promise<DesktopDevice>;
    holdRenewMs?: number;
    /** The member took this computer off their list. */
    onDeviceRemoved?: () => Promise<void>;
  },
  threadId: string,
  turnId: string,
): Promise<CliAgentTurnHold | null> {
  const { cloud, confirmContinueHere, holdRenewMs } = options;
  const input = { ...(await options.getDevice()), turnId };
  try {
    const hold = await cloud
      .startLocalTurn(threadId, input)
      .catch(async (error: unknown) => {
        if (!isOnOtherComputer(error) || !(await confirmContinueHere?.())) {
          throw error;
        }
        return cloud.startLocalTurn(threadId, {
          ...input,
          isContinuedHere: true,
        });
      });
    return (
      hold && new CliAgentTurnHold(cloud, threadId, turnId, hold, holdRenewMs)
    );
  } catch (error) {
    if (hasCode(error, AGENT_DEVICE_REMOVED_CODE)) {
      await options.onDeviceRemoved?.();
      throw new DesktopCliAgentRequestError(
        'This computer was removed from Genfeed. Sign out and sign in again to use it.',
      );
    }
    if (isOnOtherComputer(error)) {
      throw new DesktopCliAgentRequestError(
        'This conversation stays on the other computer. Continue it there, or send your message again to move it here.',
      );
    }
    if (error instanceof DesktopCloudResponseError && error.status === 409) {
      throw new DesktopCliAgentRequestError(
        'This conversation is running somewhere else. Wait for the reply or stop it first.',
      );
    }
    throw error;
  }
}

function isOnOtherComputer(error: unknown): boolean {
  return hasCode(error, AGENT_THREAD_ON_OTHER_COMPUTER_CODE);
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof DesktopCloudResponseError && error.code === code;
}
