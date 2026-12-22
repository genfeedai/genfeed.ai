import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getThreadEvents } from '../../src/api/threads';

/** A thread events endpoint: it pages only for a caller that sends `limit`. */
const server = vi.hoisted(() => ({
  isPaged: true,
  respond(path: string) {
    const params = new URL(path, 'https://api.example').searchParams;
    const after = Number(params.get('afterSequence') ?? 0);
    const limit = server.isPaged ? Number(params.get('limit') ?? 0) : 0;
    const remaining = Array.from({ length: server.stored }, (_, index) => ({
      sequence: index + 1,
    })).filter((event) => event.sequence > after);
    const page = limit ? remaining.slice(0, limit) : remaining;
    server.responseSizes.push(page.length);
    const headers = new Headers();
    if (limit) {
      headers.set('x-has-more', String(remaining.length > page.length));
    }
    return { _data: page, headers };
  },
  responseSizes: [] as number[],
  stored: 0,
}));

vi.mock('../../src/config/store', () => ({
  getApiKey: () => 'key',
  getApiUrl: () => 'https://api.example/v1',
}));

vi.mock('ofetch', () => ({
  ofetch: {
    create: () =>
      Object.assign(async (path: string) => server.respond(path)._data, {
        raw: async (path: string) => server.respond(path),
      }),
  },
}));

const sequencesUpTo = (last: number, first = 1) =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

describe('reading a long thread event log', () => {
  beforeEach(() => {
    server.isPaged = true;
    server.stored = 1_200;
    server.responseSizes = [];
  });

  it('returns every event from bounded pages', async () => {
    const events = await getThreadEvents('thread-1');

    expect(events.map((event) => event.sequence)).toEqual(sequencesUpTo(1_200));
    expect(Math.max(...server.responseSizes)).toBeLessThanOrEqual(500);
  });

  it('starts after the given sequence', async () => {
    const events = await getThreadEvents('thread-1', 900);

    expect(events.map((event) => event.sequence)).toEqual(sequencesUpTo(1_200, 901));
  });

  it('keeps the whole log of an API that does not page', async () => {
    server.isPaged = false;

    const events = await getThreadEvents('thread-1');

    expect(events).toHaveLength(1_200);
    expect(server.responseSizes).toEqual([1_200]);
  });
});
