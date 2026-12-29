import { beforeEach, describe, expect, it, vi } from 'vitest';

const init = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({ init, setTags: vi.fn() }));

describe('website Sentry on the server and edge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it.each([
    ['server', () => import('./sentry.server.config')],
    ['edge', () => import('./sentry.edge.config')],
  ])('sends no private path from the %s runtime', async (_runtime, load) => {
    await load();

    expect(
      init.mock.calls[0][0].beforeSend({
        contexts: { nextjs: { request_path: '/christmas/film/key' } },
      }),
    ).toEqual({ contexts: { nextjs: {} } });
  });
});
