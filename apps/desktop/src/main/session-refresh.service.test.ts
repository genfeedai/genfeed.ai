import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';
import { EventEmitter } from 'node:events';
import type { IDesktopSession } from './session-record.util';
import {
  DesktopSessionRefreshService,
  SESSION_REFRESH_INTERVAL_MS,
  SESSION_RETRY_INTERVAL_MS,
} from './session-refresh.service';

const SESSION: IDesktopSession = {
  issuedAt: '2026-08-05T12:00:00.000Z',
  sessionCookie: {
    cookieName: 'better-auth.session_token',
    cookieValue: 'token.signature',
    expiresAt: '2099-09-04T12:00:00.000Z',
    httpOnly: true,
    path: '/',
    sameSite: 'lax',
    secure: false,
  },
  token: 'gf_desktop_key',
  userId: 'user-123',
};

type Answer = 'rejected' | 'unavailable' | 'valid';

const createHarness = (
  initial: { failure?: Error; answer?: Answer; isUnconfirmed?: boolean } = {},
) => {
  const events: string[] = [];
  const powerEvents = new EventEmitter();
  const api = { answer: initial.answer ?? 'valid' };
  let session: IDesktopSession | null = SESSION;
  let isUnconfirmed = initial.isUnconfirmed ?? false;

  const service = new DesktopSessionRefreshService({
    log: (_level, message) => {
      events.push(message);
    },
    onRecovered: async () => {
      events.push('recovered');
    },
    onSignedOut: async () => {
      events.push('signed out');
    },
    powerEvents,
    sessionService: {
      getSession: () => session,
      get hasUnconfirmedSession() {
        return isUnconfirmed;
      },
      validateStoredSession: async () => {
        events.push('checked');
        if (initial.failure) throw initial.failure;
        isUnconfirmed = api.answer === 'unavailable';
        if (api.answer === 'rejected') session = null;
        return session;
      },
    },
  });

  return { api, events, powerEvents, service };
};

const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};

describe('DesktopSessionRefreshService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps session details out of refresh errors', async () => {
    const { events, service } = createHarness({
      failure: new Error(SESSION.token),
    });
    await service.refresh();
    service.dispose();
    expect(events.join(' ')).not.toContain(SESSION.token);
  });

  it('keeps renewing the login while the app stays open', async () => {
    const { events, service } = createHarness();
    service.start();

    jest.advanceTimersByTime(SESSION_REFRESH_INTERVAL_MS);
    await flush();
    jest.advanceTimersByTime(SESSION_REFRESH_INTERVAL_MS);
    await flush();

    expect(events).toEqual(['checked', 'checked']);
    service.dispose();
  });

  it('retries quickly during an outage and reopens the app after it', async () => {
    const { api, events, service } = createHarness({
      answer: 'unavailable',
      isUnconfirmed: true,
    });
    service.start();

    jest.advanceTimersByTime(SESSION_RETRY_INTERVAL_MS);
    await flush();
    expect(events).toEqual(['checked']);

    api.answer = 'valid';
    jest.advanceTimersByTime(SESSION_RETRY_INTERVAL_MS);
    await flush();
    expect(events).toEqual(['checked', 'checked', 'recovered']);
    service.dispose();
  });

  it('checks on wake and shows sign-in once the login is rejected', async () => {
    const { events, powerEvents, service } = createHarness({
      answer: 'rejected',
    });
    service.start();

    powerEvents.emit('resume');
    powerEvents.emit('resume');
    await flush();
    expect(events).toEqual(['checked', 'signed out']);

    powerEvents.emit('resume');
    await flush();
    expect(events).toEqual(['checked', 'signed out']);
    service.dispose();
  });

  it('stops checking once disposed', async () => {
    const { events, powerEvents, service } = createHarness();
    service.start();
    service.dispose();

    powerEvents.emit('resume');
    jest.advanceTimersByTime(SESSION_REFRESH_INTERVAL_MS);
    await flush();

    expect(events).toEqual([]);
  });
});
