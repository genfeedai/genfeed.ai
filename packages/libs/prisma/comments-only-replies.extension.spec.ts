import { describe, expect, it } from 'vitest';
import { createCommentsOnlyRepliesExtension } from './comments-only-replies.extension';

const { query } = createCommentsOnlyRepliesExtension();
const captured = (capture: Record<string, unknown>) => ({
  targetSettings: { extensionCapture: capture },
});

const WRITES = [
  ['create', (row: object) => ({ data: row })],
  ['createMany', (row: object) => ({ data: [{}, row] })],
  ['createManyAndReturn', (row: object) => ({ data: [row] })],
  ['upsert', (row: object) => ({ create: row, update: {}, where: {} })],
] as const;

async function write(
  model: 'post' | 'sourcePost',
  operation: (typeof WRITES)[number][0],
  args: unknown,
) {
  const written: unknown[] = [];
  await query[model][operation]({
    args,
    query: async (passed) => written.push(passed),
  });
  return written;
}

describe('replies are stored only as comments', () => {
  it.each(WRITES)('refuses a reply on %s', async (operation, toArgs) => {
    await expect(
      write('sourcePost', operation, toArgs({ kind: 'REPLY' })),
    ).rejects.toThrow('stored as a comment');
    await expect(
      write('post', operation, toArgs(captured({ publicationKind: 'reply' }))),
    ).rejects.toThrow('stored as a comment');
  });

  it.each(WRITES)(
    'lets posts and thread segments through on %s',
    async (operation, toArgs) => {
      for (const kind of ['POST', 'QUOTE', 'THREAD_SEGMENT', undefined]) {
        const args = toArgs({ kind });
        expect(await write('sourcePost', operation, args)).toEqual([args]);
      }
      for (const row of [
        {},
        { parentId: 'thread-head' },
        captured({ publicationKind: 'post' }),
        captured({ isThreadSegment: true, publicationKind: 'reply' }),
      ]) {
        const args = toArgs(row);
        expect(await write('post', operation, args)).toEqual([args]);
      }
    },
  );
});
