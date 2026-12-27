import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BrowserMcpAction, BrowserMcpCaller } from '../src';
import { LocalControlPlaneServer } from '../src/local-control-plane.server';

describe('/mcp/browser', () => {
  let server: LocalControlPlaneServer;
  let runs: [BrowserMcpCaller, BrowserMcpAction][];
  let released: string[];
  let waitFor: (signal: AbortSignal) => Promise<void>;

  beforeEach(async () => {
    runs = [];
    released = [];
    waitFor = async () => undefined;
    server = new LocalControlPlaneServer({
      browserHost: {
        releaseTurn: (turnId) => released.push(turnId),
        run: async (caller, action, signal) => {
          runs.push([caller, action]);
          await waitFor(signal);
          if (action.type === 'back')
            throw new Error('There is no earlier page.');
          return [{ text: 'the page', type: 'text' }];
        },
      },
      databasePath: ':memory:',
    });
    await server.start();
  });
  afterEach(() => server.stop());

  const bind = (target = server) =>
    target.bindTurn({
      threadId: 'thread-1',
      turnId: 'turn-1',
      upstreamEndpoint: 'https://mcp.genfeed.ai/mcp',
      upstreamToken: 'gf_secret',
    });
  const call = async (
    { browserEndpoint, turnToken }: ReturnType<typeof bind>,
    name: string,
    args: Record<string, unknown> = {},
    signal?: AbortSignal,
  ) => {
    const response = await fetch(String(browserEndpoint), {
      body: JSON.stringify({
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: args, name },
      }),
      headers: { Authorization: `Bearer ${turnToken}` },
      method: 'POST',
      signal,
    });
    return { body: await response.json(), status: response.status };
  };

  it('runs an action for the turn the token belongs to', async () => {
    const { body } = await call(bind(), 'browser_open', {
      threadId: 'someone-else',
      url: 'x.com',
    });
    expect(body.result.content).toEqual([{ text: 'the page', type: 'text' }]);
    expect(runs).toEqual([
      [
        { threadId: 'thread-1', turnId: 'turn-1' },
        { type: 'open', url: 'x.com' },
      ],
    ]);
  });

  it('withdraws an action when the agent stops waiting for it', async () => {
    const withdrawn = Promise.withResolvers<void>();
    const connection = new AbortController();
    waitFor = (signal) => {
      signal.addEventListener('abort', () => withdrawn.resolve());
      connection.abort();
      return withdrawn.promise;
    };
    await expect(
      call(bind(), 'browser_click', { ref: 1 }, connection.signal),
    ).rejects.toThrow();
    await withdrawn.promise;
  });

  it('tells the agent why an action was refused', async () => {
    const { body } = await call(bind(), 'browser_back');
    expect(body.result).toMatchObject({
      content: [{ text: 'There is no earlier page.' }],
      isError: true,
    });
  });

  it.each([
    ['browser_click', { ref: '1' }],
    ['browser_click', { ref: 0 }],
    ['browser_press', { key: 'F12' }],
    ['browser_type', { ref: 1, text: 'x'.repeat(25_001) }],
    ['browser_cookies', {}],
  ])('never passes on invalid input: %s', async (name, args) => {
    const { body } = await call(bind(), name, args);
    expect(body.result.isError).toBe(true);
    expect(runs).toEqual([]);
  });

  it('ends with the turn: the token stops working and the browser is freed', async () => {
    const turn = bind();
    turn.revoke();
    expect((await call(turn, 'browser_read')).status).toBe(401);
    expect(runs).toEqual([]);
    expect(released).toEqual(['turn-1']);
  });

  it('offers no browser where there is none', async () => {
    const plain = new LocalControlPlaneServer({ databasePath: ':memory:' });
    await plain.start();
    expect(bind(plain).browserEndpoint).toBeUndefined();
    await plain.stop();
  });
});
