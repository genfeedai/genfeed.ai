import type { TimelineEntry } from '@genfeedai/agent/utils/derive-timeline';
import { describe, expect, it } from 'vitest';
import { resolveMessageAuthors } from './resolve-message-authors.util';

const NAMES: Record<string, string> = { ana: 'Ana', ben: 'Ben' };

function authors(isShared: boolean) {
  return {
    authorOf: (userId: string) =>
      NAMES[userId] ? { name: NAMES[userId] } : undefined,
    isShared,
  };
}

function turns(...userIds: string[]): TimelineEntry[] {
  return userIds.map(
    (userId, index) =>
      ({
        id: `entry-${index}`,
        kind: 'user-message',
        message: { id: `m${index}`, role: 'user', userId },
      }) as unknown as TimelineEntry,
  );
}

function names(timeline: TimelineEntry[], isShared: boolean) {
  return [...resolveMessageAuthors(timeline, authors(isShared))].map(
    ([id, author]) => `${id}:${author.name}`,
  );
}

describe('resolveMessageAuthors', () => {
  it('names no one in a private thread with one author', () => {
    expect(names(turns('ana', 'ana'), false)).toEqual([]);
  });

  it('names the author of a shared thread even before a second one writes', () => {
    expect(names(turns('ana', 'ana'), true)).toEqual(['m0:Ana']);
  });

  it('names each member once per run of their turns', () => {
    expect(names(turns('ana', 'ana', 'ben', 'ana'), false)).toEqual([
      'm0:Ana',
      'm2:Ben',
      'm3:Ana',
    ]);
  });

  it('leaves a turn unnamed when the directory does not know its author', () => {
    expect(names(turns('ana', 'gone'), false)).toEqual(['m0:Ana']);
  });

  it('names no one without a host that supplies authors', () => {
    expect(resolveMessageAuthors(turns('ana', 'ben'), null).size).toBe(0);
  });
});
