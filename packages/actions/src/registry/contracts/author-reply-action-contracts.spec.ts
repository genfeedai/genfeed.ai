import { describe, expect, it } from 'vitest';
import { getAuthorReplyActionContract } from './author-reply-action-contracts';

describe('reply post-watch action contracts', () => {
  // The contracts are closed, so a reason they do not list fails the watch run.
  it.each(['reply.post-watch.fetch', 'reply.post-watch.finalize'])(
    'lets %s report a read skipped because the X app is out of credits',
    (actionId) => {
      const outputSchema = getAuthorReplyActionContract(actionId)?.outputSchema;

      expect(outputSchema).toMatchObject({
        additionalProperties: false,
        properties: {
          blockedReason: { enum: ['credits_depleted'], type: 'string' },
        },
      });
      expect(outputSchema).not.toMatchObject({
        required: expect.arrayContaining(['blockedReason']),
      });
    },
  );

  it('passes the skipped read on from fetch to finalize', () => {
    expect(
      getAuthorReplyActionContract('reply.post-watch.finalize')?.inputSchema,
    ).toMatchObject({
      properties: {
        state: {
          properties: { blockedReason: { enum: ['credits_depleted'] } },
        },
      },
    });
  });
});
