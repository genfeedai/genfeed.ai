import { describe, expect, it, jest } from 'bun:test';
import { AGENT_DEVICE_REMOVED_CODE } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { CliAgentTurnHold, holdCliAgentThread } from './cli-agent-turn-hold';
import { DesktopCloudResponseError } from './cloud.service';

const HOLD = { deviceId: 'device-1', fence: 1 };

describe('CliAgentTurnHold', () => {
  const running = { isHeld: true, isStopRequested: false };
  const makeHold = (renewLocalTurn: () => Promise<typeof running>) =>
    new CliAgentTurnHold(
      { releaseLocalTurn: async () => undefined, renewLocalTurn },
      'thread-1',
      'turn-1',
      HOLD,
    );

  it.each([401, 403, 404])('stops immediately on HTTP %i', async (status) => {
    jest.useFakeTimers();
    const hold = makeHold(async () => {
      throw new DesktopCloudResponseError(status, 'Denied');
    });
    let stopped = false;
    hold.onEnd(() => {
      stopped = true;
    });
    try {
      jest.advanceTimersByTime(10_000);
      await Promise.resolve();
      await Promise.resolve();
      expect(stopped).toBe(true);
    } finally {
      hold.stop();
      jest.useRealTimers();
    }
  });

  it('expires at 20 seconds even with a hung renewal and ignores a late success', async () => {
    jest.useFakeTimers();
    const pending = Promise.withResolvers<typeof running>();
    const hold = makeHold(() => pending.promise);
    let stopped = false;
    hold.onEnd(() => {
      stopped = true;
    });
    try {
      jest.advanceTimersByTime(19_999);
      expect(stopped).toBe(false);
      jest.advanceTimersByTime(1);
      expect(stopped).toBe(true);
      pending.resolve(running);
      expect(await hold.confirmAccess()).toBe(false);
    } finally {
      hold.stop();
      jest.useRealTimers();
    }
  });

  it('drops a waiting permission decision at the offline deadline', async () => {
    jest.useFakeTimers();
    const hold = makeHold(async () => {
      throw new TypeError('offline');
    });
    try {
      const confirmed = hold.confirmPermission();
      await Promise.resolve();
      await Promise.resolve();
      jest.advanceTimersByTime(20_000);
      expect(await confirmed).toBe(false);
    } finally {
      hold.stop();
      jest.useRealTimers();
    }
  });

  it('extends the deadline only on fresh success and refuses an offline answer', async () => {
    jest.useFakeTimers();
    let connected = true;
    const hold = makeHold(async () => {
      if (!connected) throw new TypeError('offline');
      return running;
    });
    let stopped = false;
    hold.onEnd(() => {
      stopped = true;
    });
    try {
      jest.advanceTimersByTime(10_000);
      await Promise.resolve();
      await Promise.resolve();
      connected = false;
      jest.advanceTimersByTime(19_999);
      expect(stopped).toBe(false);
      expect(await hold.confirmAccess()).toBe(false);
      jest.advanceTimersByTime(1);
      expect(stopped).toBe(true);
    } finally {
      hold.stop();
      jest.useRealTimers();
    }
  });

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

  it('rejects a start reply that spent the offline window in transit', async () => {
    jest.useFakeTimers();
    try {
      const offer = await holdCliAgentThread(
        {
          cloud: {
            releaseLocalTurn: async () => undefined,
            renewLocalTurn: async () => running,
            startLocalTurn: async () => {
              jest.advanceTimersByTime(20_000);
              return HOLD;
            },
          },
          getDevice: async () => ({ deviceName: 'Mac', installKey: 'key-1' }),
        },
        'thread-1',
        'turn-1',
      ).catch(() => null);
      offer?.stop();
      expect(offer).toBeNull();
    } finally {
      jest.useRealTimers();
    }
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
