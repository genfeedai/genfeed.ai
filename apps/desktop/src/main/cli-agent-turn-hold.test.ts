import { describe, expect, it } from 'bun:test';
import { CliAgentTurnHold } from './cli-agent-turn-hold';

const HOLD = { deviceId: 'device-1', fence: 1 };

describe('CliAgentTurnHold', () => {
  it('ends a turn whose thread was moved away while it was still launching', async () => {
    const answered = Promise.withResolvers<void>();
    const hold = new CliAgentTurnHold(
      {
        releaseLocalTurn: async () => undefined,
        renewLocalTurn: async () => {
          answered.resolve();
          return { isHeld: false, isStopRequested: false };
        },
      },
      'thread-1',
      'turn-1',
      HOLD,
      1,
    );
    await answered.promise;
    await Bun.sleep(5);

    let ended = 0;
    hold.onEnd(() => {
      ended += 1;
    });

    expect(ended).toBe(1);
  });
});
