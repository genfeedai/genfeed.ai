import { AGENT_DEVICE_ONLINE_MS } from '@genfeedai/contracts/constants/agent-device.constant';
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
  startLocalTurn(
    threadId: string,
    input: IAgentLocalTurnStartInput,
  ): Promise<IAgentLocalTurnHold>;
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

/** Two renewal periods, matching the server's definition of an offline computer.
 * The watchdog runs independently of fetch, whose timeout is longer. */
export class CliAgentTurnHold {
  /** The running turn ends the hold from here on, not the launch. */
  isHandedOver = false;
  private hasEnded = false;
  private lostAccess = false;
  private endTurn: (() => void) | null = null;
  private deadline = 0;
  private readonly waitingForRenewal = new Set<(granted: boolean) => void>();
  private watchdog: NodeJS.Timeout | undefined;
  private timer: NodeJS.Timeout | null;

  constructor(
    private readonly client: CliAgentTurnHoldClient,
    private readonly threadId: string,
    private readonly turnId: string,
    private readonly hold: IAgentLocalTurnHold,
    renewMs = AGENT_TURN_CLAIM_RENEW_MS,
    sentAt = Date.now(),
  ) {
    this.timer = setInterval(() => void this.confirmAccess(), renewMs);
    this.extend(sentAt);
  }

  get canSave(): boolean {
    return !this.lostAccess;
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
    for (const resolve of this.waitingForRenewal) resolve(false);
    this.waitingForRenewal.clear();
    clearTimeout(this.watchdog);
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

  apply(state: IAgentLocalTurnState): void {
    if (!this.timer || this.hasEnded) return;
    if (state.isHeld === true && state.isStopRequested === false) return;
    this.end(state.isHeld === true && state.isStopRequested === true);
  }

  private end(isRequestedStop = false): void {
    if (this.hasEnded) return;
    this.lostAccess = !isRequestedStop;
    this.hasEnded = true;
    this.stop();
    this.endTurn?.();
  }

  private extend(sentAt: number): void {
    // A slow or out-of-order reply cannot grant time after its request's deadline.
    const deadline = sentAt + AGENT_DEVICE_ONLINE_MS;
    if (deadline <= this.deadline) return;
    this.deadline = deadline;
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.end(), deadline - Date.now());
  }

  /** Keep the dialog submission pending across a transport failure. Only a
   * renewal begun after the answer can release it, and stopping cancels it. */
  async confirmPermission(): Promise<boolean> {
    if (await this.confirmAccess()) return Boolean(this.timer);
    if (!this.timer) return false;
    const renewed = await new Promise<boolean>((resolve) => {
      this.waitingForRenewal.add(resolve);
    });
    return renewed && Boolean(this.timer);
  }

  async confirmAccess(): Promise<boolean> {
    if (!this.timer) return false;
    const waiting = [...this.waitingForRenewal];
    const sentAt = Date.now();
    if (sentAt >= this.deadline) {
      this.end();
      return false;
    }
    try {
      const state = await this.client.renewLocalTurn(
        this.threadId,
        this.turnId,
        this.hold.fence,
      );
      if (!this.timer) return false;
      if (Date.now() >= this.deadline) this.end();
      this.apply(state);
      if (this.hasEnded) return false;
      this.extend(sentAt);
      for (const resolve of waiting) {
        this.waitingForRenewal.delete(resolve);
        resolve(true);
      }
      return true;
    } catch (error) {
      if (this.timer && isAccessDenied(error)) this.end();
      return false;
    }
  }
}

/**
 * Makes this computer the one place the thread runs, for this turn. When
 * another computer owns the thread, the member decides whether it moves here.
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
): Promise<CliAgentTurnHold> {
  const { cloud, confirmContinueHere, holdRenewMs } = options;
  const input = { ...(await options.getDevice()), turnId };
  try {
    let sentAt = Date.now();
    const hold = await cloud
      .startLocalTurn(threadId, input)
      .catch(async (error: unknown) => {
        if (!isOnOtherComputer(error) || !(await confirmContinueHere?.())) {
          throw error;
        }
        sentAt = Date.now();
        return cloud.startLocalTurn(threadId, {
          ...input,
          isContinuedHere: true,
        });
      });
    if (
      Date.now() - sentAt >= AGENT_DEVICE_ONLINE_MS ||
      !hold?.deviceId ||
      !Number.isSafeInteger(hold.fence) ||
      hold.fence < 1
    ) {
      throw new DesktopCliAgentRequestError(
        'The server did not grant this turn.',
      );
    }
    return new CliAgentTurnHold(
      cloud,
      threadId,
      turnId,
      hold,
      holdRenewMs,
      sentAt,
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

export function isAccessDenied(error: unknown): boolean {
  return (
    error instanceof DesktopCloudResponseError &&
    [401, 403, 404].includes(error.status)
  );
}
