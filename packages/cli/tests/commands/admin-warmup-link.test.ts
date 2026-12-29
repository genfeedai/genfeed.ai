import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWarmupCommand } from '../../src/commands/admin/warmup';

const state = vi.hoisted(() => ({
  printed: [] as unknown[],
  requests: [] as Array<{ body?: unknown; path: string }>,
}));

const ADDRESS = `https://genfeed.ai/@northwind/invite/${'a'.repeat(43)}`;
const LINK = {
  ctaClickCount: 1,
  expiresAt: '2099-07-13T10:00:00.000Z',
  id: 'link-1',
  viewCount: 3,
};

vi.mock('../../src/ui/theme', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/ui/theme')>()),
  print: (value?: unknown) => state.printed.push(value),
  printJson: (value: unknown) => state.printed.push(JSON.stringify(value)),
}));

vi.mock('../../src/api/admin-client', () => ({
  adminDelete: vi.fn(),
  adminGet: async (path: string) => {
    state.requests.push({ path });
    return {
      data: {
        attributes: {
          draftPosts: [{ id: 'post-1', platform: 'linkedin', text: 'Spring hours' }],
          previews: [LINK],
        },
        id: 'warm-1',
        type: 'warmup-account',
      },
    };
  },
  adminPatch: vi.fn(),
  adminPost: async (path: string, body: unknown) => {
    state.requests.push({ body, path });
    return {
      data: {
        attributes: { ...LINK, ...(path.endsWith('/previews') ? { url: ADDRESS } : {}) },
        id: 'link-1',
        type: 'content-preview',
      },
    };
  },
}));

const run = (...args: string[]) =>
  createWarmupCommand().parseAsync(['link', ...args], { from: 'user' });
const output = () => state.printed.join('\n');

describe('genfeed admin warmup link', () => {
  beforeEach(() => {
    Object.assign(state, { printed: [], requests: [] });
  });

  it('lists links with their counts and the drafts a new one can show', async () => {
    await run('list', 'warm-1');

    expect(output()).toContain('views 3, claim clicks 1');
    expect(output()).toContain('Spring hours');
    expect(state.requests).toEqual([{ path: '/admin/warmup-accounts/warm-1' }]);
  });

  it('only previews a mint, revoke or extend without --yes', async () => {
    await run('mint', 'warm-1', '--post', 'post-1');
    await run('revoke', 'warm-1', 'link-1');
    await run('extend', 'warm-1', 'link-1');

    expect(state.requests).toEqual([]);
  });

  it('prints the address once when it creates a link', async () => {
    await run('mint', 'warm-1', '--post', 'post-1', 'post-2', '--days', '7', '--yes');

    expect(state.requests).toEqual([
      {
        body: { expiresInDays: 7, postIds: ['post-1', 'post-2'] },
        path: '/admin/warmup-accounts/warm-1/previews',
      },
    ]);
    expect(output().split(ADDRESS)).toHaveLength(2);
  });

  it('revokes and extends a link', async () => {
    await run('revoke', 'warm-1', 'link-1', '--yes');
    await run('extend', 'warm-1', 'link-1', '--days', '3', '--yes');

    expect(state.requests.map((request) => request.path)).toEqual([
      '/admin/warmup-accounts/warm-1/previews/link-1/revoke',
      '/admin/warmup-accounts/warm-1/previews/link-1/extend',
    ]);
    expect(state.requests[1]?.body).toEqual({ extendByDays: 3 });
  });
});
