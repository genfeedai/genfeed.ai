import { AGENT_TURN_CLAIM_RENEW_MS } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  IAgentLocalTurnHold,
  IAgentLocalTurnState,
} from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';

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
