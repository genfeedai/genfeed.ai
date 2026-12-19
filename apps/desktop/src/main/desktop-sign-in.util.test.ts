import { describe, expect, it } from 'bun:test';
import type {
  IDesktopSession,
  IDesktopSignInProgress,
} from '@genfeedai/contracts/desktop';
import { completeDesktopSignIn } from './desktop-sign-in.util';
import type { DesktopAuthCallbackResult } from './session.service';

const session: IDesktopSession = {
  issuedAt: '2026-12-19T00:00:00.000Z',
  token: 'gf_test',
  userId: 'user-1',
};

const run = async (
  result: DesktopAuthCallbackResult,
  openApp: () => Promise<void> = async () => undefined,
) => {
  const events: string[] = [];
  const progress: IDesktopSignInProgress[] = [];
  const returned = await completeDesktopSignIn({
    exchange: async () => {
      events.push('exchange');
      return result;
    },
    openApp: async (_session, continuation) => {
      events.push(`open:${continuation ?? '/'}`);
      await openApp();
    },
    reportAppLoadFailure: async (error) => {
      events.push(`load-failed:${(error as Error).message}`);
    },
    reportProgress: (next) => {
      events.push(next.status);
      progress.push(next);
    },
    syncSession: async () => {
      events.push('sync');
    },
  });
  return { events, progress, returned };
};

describe('completeDesktopSignIn', () => {
  it('reports the sign-in before the exchange, then opens the app', async () => {
    const { events, returned } = await run({
      continuation: '/oauth/consent',
      isOk: true,
      session,
    });

    expect(events).toEqual([
      'signing-in',
      'exchange',
      'sync',
      'open:/oauth/consent',
    ]);
    expect(returned.isOk).toBe(true);
  });

  it('reports why the exchange failed and leaves the sign-in page open', async () => {
    const { events, progress } = await run({
      error: { code: 'exchange-failed', message: 'Cancelled.' },
      isOk: false,
    });

    expect(events).toEqual(['signing-in', 'exchange', 'sync', 'failed']);
    expect(progress.at(-1)).toEqual({
      message: 'Cancelled.',
      status: 'failed',
    });
  });

  it('keeps the login when only the app failed to load', async () => {
    const { events, returned } = await run(
      { isOk: true, session },
      async () => {
        throw new Error('offline');
      },
    );

    expect(events.at(-1)).toBe('load-failed:offline');
    expect(returned.isOk).toBe(true);
  });
});
