import {
  UNATTRIBUTED_FORWARDED_HEADER,
  UNATTRIBUTED_FORWARDED_VALUE,
} from '@genfeedai/contracts/constants';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type BetterAuthServerTokenFailure,
  getBetterAuthServerToken,
  isTransientBetterAuthTokenFailure,
  resetBetterAuthServerTokenCache,
} from './server';

/** Settles after a macrotask so a second caller can join the pending request. */
function settleLater(outcome: Error | Response): Promise<Response> {
  return new Promise((resolve, reject) => {
    setImmediate(() => {
      if (outcome instanceof Error) {
        reject(outcome);
        return;
      }
      resolve(outcome);
    });
  });
}

/**
 * Holds every cookie digest until the test releases it, so the order in which
 * concurrent callers reach the shared cache is the test's, not the thread
 * pool's.
 */
function holdCookieDigests(): { release: (call: number) => void } {
  const releases: Array<() => void> = [];
  vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(
    () =>
      new Promise<ArrayBuffer>((resolve) => {
        releases.push(() => resolve(new ArrayBuffer(32)));
      }),
  );
  return {
    release: (call: number) => {
      const release = releases[call - 1];
      if (!release) {
        throw new Error(`cookie digest ${call} was never requested`);
      }
      release();
    },
  };
}

describe('getBetterAuthServerToken', () => {
  beforeEach(() => {
    resetBetterAuthServerTokenCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('forwards the session cookie and declares the visitor unknown', async () => {
    const fetchMock = vi.fn(async () => Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getBetterAuthServerToken('session=abc')).resolves.toBe('jwt');

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(init.headers).toEqual({
      cookie: 'session=abc',
      [UNATTRIBUTED_FORWARDED_HEADER]: UNATTRIBUTED_FORWARDED_VALUE,
    });
  });

  it('gives every token request a timeout signal', async () => {
    const fetchMock = vi.fn(async () => Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);

    await getBetterAuthServerToken('session=abc');

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('reports a timeout as a final transient failure and does not cache it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
      .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
      .mockResolvedValueOnce(Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);
    const failures: BetterAuthServerTokenFailure[] = [];

    const first = getBetterAuthServerToken('session=abc', {
      onFailure: (failure) => failures.push(failure),
    });
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(300);
      expect(failures).toHaveLength(2);
    });

    await expect(first).resolves.toBeNull();
    expect(
      failures.map(({ code, isFinal, reason }) => ({ code, isFinal, reason })),
    ).toEqual([
      { code: 'ETIMEDOUT', isFinal: false, reason: 'network' },
      { code: 'ETIMEDOUT', isFinal: true, reason: 'network' },
    ]);
    expect(
      isTransientBetterAuthTokenFailure(failures.at(-1) ?? failures[0]),
    ).toBe(true);
    await expect(getBetterAuthServerToken('session=abc')).resolves.toBe('jwt');
  });

  it('keeps a throwing onFailure from poisoning the key or changing the outcome', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);
    const onFailure = vi.fn(() => {
      throw new Error('reporter down');
    });

    await expect(
      getBetterAuthServerToken('session=abc', { onFailure }),
    ).resolves.toBeNull();
    await expect(getBetterAuthServerToken('session=abc')).resolves.toBe('jwt');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ reason: 'network' as const }, true],
    [{ reason: 'http' as const, status: 503 }, true],
    [{ reason: 'prerender-ended' as const }, true],
    [{ reason: 'suspended' as const }, true],
    [{ reason: 'http' as const, status: 401 }, false],
    [{ reason: 'http' as const, status: 403 }, false],
    [{ reason: 'missing-token' as const, status: 200 }, false],
  ])('classifies %j as transient: %s', (partial, expected) => {
    expect(
      isTransientBetterAuthTokenFailure({
        attempt: 1,
        isFinal: true,
        ...partial,
      }),
    ).toBe(expected);
  });

  it('requests the token from the URL the caller names', async () => {
    const fetchMock = vi.fn(async () => Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);

    await getBetterAuthServerToken('session=abc', {
      tokenUrl: 'http://api.internal:3010/v1/auth/token',
    });

    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://api.internal:3010/v1/auth/token');
  });

  it('retries once after a 5xx and reports the failed attempt', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);
    const onFailure = vi.fn();

    await expect(
      getBetterAuthServerToken('session=abc', { onFailure }),
    ).resolves.toBe('jwt');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onFailure.mock.calls.map(([failure]) => failure)).toEqual([
      { attempt: 1, isFinal: false, reason: 'http', status: 503 },
    ]);
  });

  it('retries once after a network error and returns null when both fail', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    vi.stubGlobal('fetch', fetchMock);
    const onFailure = vi.fn();

    await expect(
      getBetterAuthServerToken('session=abc', { onFailure }),
    ).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onFailure.mock.calls.map(([failure]) => failure)).toEqual([
      { attempt: 1, error: 'fetch failed', isFinal: false, reason: 'network' },
      { attempt: 2, error: 'fetch failed', isFinal: true, reason: 'network' },
    ]);
  });

  it('keeps the system error code of a network failure', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('fetch failed', {
        cause: Object.assign(
          new Error('connect ECONNREFUSED 10.0.0.1:443 api.internal'),
          { code: 'ECONNREFUSED' },
        ),
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const onFailure = vi.fn();

    await getBetterAuthServerToken('session=abc', { onFailure });

    expect(onFailure.mock.calls.map(([failure]) => failure)).toEqual([
      {
        attempt: 1,
        code: 'ECONNREFUSED',
        error: 'fetch failed',
        isFinal: false,
        reason: 'network',
      },
      {
        attempt: 2,
        code: 'ECONNREFUSED',
        error: 'fetch failed',
        isFinal: true,
        reason: 'network',
      },
    ]);
  });

  it('waits 250ms before the retry', async () => {
    vi.useFakeTimers();
    // A real digest settles on the thread pool, outside fake time, so the
    // first attempt could start after the clock has already moved.
    vi.spyOn(globalThis.crypto.subtle, 'digest').mockResolvedValue(
      new ArrayBuffer(32),
    );
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);

    const token = getBetterAuthServerToken('session=abc');
    await vi.advanceTimersByTimeAsync(249);
    const attemptsBeforePause = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1);

    expect(attemptsBeforePause).toBe(1);
    await expect(token).resolves.toBe('jwt');
  });

  it('does not retry a refused session', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const onFailure = vi.fn();

    await expect(
      getBetterAuthServerToken('session=abc', { onFailure }),
    ).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith({
      attempt: 1,
      isFinal: true,
      reason: 'http',
      status: 401,
    });
  });

  it('reports a successful answer without a token', async () => {
    const fetchMock = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);
    const onFailure = vi.fn();

    await expect(
      getBetterAuthServerToken('session=abc', { onFailure }),
    ).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith({
      attempt: 1,
      isFinal: true,
      reason: 'missing-token',
      status: 200,
    });
  });

  it('skips the call without a session cookie', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(getBetterAuthServerToken('')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('serves repeat calls for the same session from one request', async () => {
    const fetchMock = vi.fn(async () => Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getBetterAuthServerToken('session=abc')).resolves.toBe('jwt');
    await expect(getBetterAuthServerToken('session=abc')).resolves.toBe('jwt');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shares one request between concurrent calls', async () => {
    const fetchMock = vi.fn(async () => Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      Promise.all([
        getBetterAuthServerToken('session=abc'),
        getBetterAuthServerToken('session=abc'),
        getBetterAuthServerToken('session=abc'),
      ]),
    ).resolves.toEqual(['jwt', 'jwt', 'jwt']);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops at a fetch cut off by the end of its prerender', async () => {
    const prerenderEnded = Object.assign(
      new Error(
        'During prerendering, fetch() rejects when the prerender is complete.',
      ),
      { digest: 'HANGING_PROMISE_REJECTION' },
    );
    const fetchMock = vi.fn(async () => {
      throw prerenderEnded;
    });
    vi.stubGlobal('fetch', fetchMock);
    const onFailure = vi.fn();

    await expect(
      getBetterAuthServerToken('session=abc', { onFailure }),
    ).resolves.toBeNull();

    expect(onFailure.mock.calls.map(([failure]) => failure)).toEqual([
      { attempt: 1, isFinal: true, reason: 'prerender-ended' },
    ]);
  });

  describe('when its server instance was suspended mid-request', () => {
    const timedOut = new DOMException('timed out', 'TimeoutError');

    /** Holds the first `/token` request open until the instance resumes. */
    function suspendFirstRequest(): {
      fetchMock: ReturnType<typeof vi.fn>;
      resumeAfter: (ms: number) => void;
    } {
      vi.useFakeTimers({ toFake: ['Date'] });
      let rejectRequest: (error: Error) => void = () => undefined;
      const fetchMock = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<Response>((_resolve, reject) => {
              rejectRequest = reject;
            }),
        )
        .mockImplementation(async () => Response.json({ token: 'live' }));
      vi.stubGlobal('fetch', fetchMock);
      return {
        fetchMock,
        resumeAfter: (ms) => {
          vi.setSystemTime(Date.now() + ms);
          rejectRequest(timedOut);
        },
      };
    }

    it('stops, and reports the suspension instead of a network failure', async () => {
      const { fetchMock, resumeAfter } = suspendFirstRequest();
      const failures: BetterAuthServerTokenFailure[] = [];

      const token = getBetterAuthServerToken('session=abc', {
        onFailure: (failure) => failures.push(failure),
      });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      resumeAfter(27_000);

      await expect(token).resolves.toBeNull();
      expect(failures).toEqual([
        {
          attempt: 1,
          code: 'ETIMEDOUT',
          error: 'timed out',
          isFinal: true,
          reason: 'suspended',
        },
      ]);
    });

    it('lets a live request that joined it ask for itself', async () => {
      const { fetchMock, resumeAfter } = suspendFirstRequest();
      const digests = holdCookieDigests();

      const suspended = getBetterAuthServerToken('session=abc');
      digests.release(1);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const live = getBetterAuthServerToken('session=abc');
      digests.release(2);
      resumeAfter(27_000);
      await vi.waitFor(() => digests.release(3));

      await expect(suspended).resolves.toBeNull();
      await expect(live).resolves.toBe('live');
    });

    it('still retries a timeout that stayed inside its own limits', async () => {
      const { fetchMock, resumeAfter } = suspendFirstRequest();

      const token = getBetterAuthServerToken('session=abc');
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      resumeAfter(3_000);

      await expect(token).resolves.toBe('live');
    });
  });

  it('asks for itself when the shared request it joined was cut off by its prerender', async () => {
    const prerenderEnded = Object.assign(new Error('prerender complete'), {
      digest: 'HANGING_PROMISE_REJECTION',
    });
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => settleLater(prerenderEnded))
      .mockImplementationOnce(async () => Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);

    // Each caller hashes its cookie with crypto.subtle before it can join, and
    // those digests settle in either order, so either caller may own the
    // shared request.
    await expect(
      Promise.all([
        getBetterAuthServerToken('session=abc'),
        getBetterAuthServerToken('session=abc'),
      ]),
    ).resolves.toEqual(expect.arrayContaining([null, 'jwt']));
  });

  it('keeps its own retry apart from a replacement request another prerender started', async () => {
    const prerenderEnded = Object.assign(new Error('prerender complete'), {
      digest: 'HANGING_PROMISE_REJECTION',
    });
    let endFirstPrerender: () => void = () => undefined;
    let endSecondPrerender: () => void = () => undefined;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_resolve, reject) => {
            endFirstPrerender = () => reject(prerenderEnded);
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_resolve, reject) => {
            endSecondPrerender = () => reject(prerenderEnded);
          }),
      )
      .mockImplementationOnce(() =>
        settleLater(Response.json({ token: 'live' })),
      );
    vi.stubGlobal('fetch', fetchMock);
    const digests = holdCookieDigests();
    const digest = vi.mocked(globalThis.crypto.subtle.digest);

    // The first prerender starts the shared request and the live request
    // joins it.
    const firstPrerender = getBetterAuthServerToken('session=abc');
    const liveRequest = getBetterAuthServerToken('session=abc');
    digests.release(1);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    digests.release(2);

    // The prerender ends, killing its fetch, and a second prerender arrives
    // while the live request is on its way back to ask for itself.
    endFirstPrerender();
    const secondPrerender = getBetterAuthServerToken('session=abc');
    await vi.waitFor(() => expect(digest).toHaveBeenCalledTimes(4));

    // The second prerender's replacement goes out first; the live request
    // must not join it.
    digests.release(3);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    digests.release(4);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    endSecondPrerender();

    await expect(liveRequest).resolves.toBe('live');
    await expect(firstPrerender).resolves.toBeNull();
    await expect(secondPrerender).resolves.toBeNull();
  });

  it('asks for itself when the shared request it joined failed on the network', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => settleLater(new TypeError('fetch failed')))
      .mockImplementationOnce(() => settleLater(new TypeError('fetch failed')))
      .mockImplementationOnce(async () => Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);

    // Each caller hashes its cookie with crypto.subtle before it can join, and
    // those digests settle in either order, so either caller may own the
    // shared request.
    await expect(
      Promise.all([
        getBetterAuthServerToken('session=abc'),
        getBetterAuthServerToken('session=abc'),
      ]),
    ).resolves.toEqual(expect.arrayContaining([null, 'jwt']));
  });

  it('does not ask again for a joined request that was refused', async () => {
    const fetchMock = vi.fn(() =>
      settleLater(new Response(null, { status: 401 })),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      Promise.all([
        getBetterAuthServerToken('session=abc'),
        getBetterAuthServerToken('session=abc'),
      ]),
    ).resolves.toEqual([null, null]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never shares a token between different sessions', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ token: 'jwt-a' }))
      .mockResolvedValueOnce(Response.json({ token: 'jwt-b' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getBetterAuthServerToken('session=a')).resolves.toBe('jwt-a');
    await expect(getBetterAuthServerToken('session=b')).resolves.toBe('jwt-b');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks again after 30 seconds', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ token: 'jwt-1' }))
      .mockResolvedValueOnce(Response.json({ token: 'jwt-2' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getBetterAuthServerToken('session=abc')).resolves.toBe(
      'jwt-1',
    );
    vi.advanceTimersByTime(30_001);
    await expect(getBetterAuthServerToken('session=abc')).resolves.toBe(
      'jwt-2',
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not cache a failed exchange', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ token: 'jwt' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getBetterAuthServerToken('session=abc')).resolves.toBeNull();
    await expect(getBetterAuthServerToken('session=abc')).resolves.toBe('jwt');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
