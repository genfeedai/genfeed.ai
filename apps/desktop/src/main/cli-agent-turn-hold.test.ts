import { describe, expect, it } from 'bun:test';
import { AGENT_DEVICE_REMOVED_CODE } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { CliAgentTurnHold, holdCliAgentThread } from './cli-agent-turn-hold';
import { DesktopCloudResponseError } from './cloud.service';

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

  it('runs nothing on a removed computer and says how to use it again', async () => {
    let removals = 0;
    const held = holdCliAgentThread(
      {
        cloud: {
          releaseLocalTurn: async () => undefined,
          renewLocalTurn: async () => ({
            isHeld: true,
            isStopRequested: false,
          }),
          startLocalTurn: async () => {
            throw new DesktopCloudResponseError(
              403,
              'Forbidden',
              AGENT_DEVICE_REMOVED_CODE,
            );
          },
        },
        getDevice: async () => ({ deviceName: 'Mac', installKey: 'key-1' }),
        onDeviceRemoved: async () => {
          removals += 1;
        },
      },
      'thread-1',
      'turn-1',
    );

    await expect(held).rejects.toThrow('Sign out and sign in again');
    expect(removals).toBe(1);
  });
});
