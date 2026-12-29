import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type LaneTask<T> = () => Promise<T>;

@Traced()
@Injectable()
export class AgentExecutionLaneService {
  private readonly lanes = new Map<string, Promise<unknown>>();

  constructor(private readonly turnClaims: AgentTurnClaimsService) {}

  /**
   * Runs a cloud turn alone in its thread: after the turns queued here, and
   * while no other process or computer runs one.
   */
  runHostedTurn<T>(
    turn: { organizationId: string; threadId: string; turnId: string },
    task: LaneTask<T>,
  ): Promise<T> {
    return this.runExclusive(turn.threadId, () =>
      this.turnClaims.runHosted(turn, task),
    );
  }

  async runExclusive<T>(laneKey: string, task: LaneTask<T>): Promise<T> {
    const previous = this.lanes.get(laneKey) ?? Promise.resolve();

    let releaseCurrentLane: (() => void) | undefined;
    const current = new Promise<void>((resolve) => {
      releaseCurrentLane = resolve;
    });

    const next = previous.catch(() => undefined).then(() => current);

    this.lanes.set(laneKey, next);

    try {
      await previous.catch(() => undefined);

      return await task();
    } finally {
      releaseCurrentLane?.();

      if (this.lanes.get(laneKey) === next) {
        this.lanes.delete(laneKey);
      }
    }
  }
}
