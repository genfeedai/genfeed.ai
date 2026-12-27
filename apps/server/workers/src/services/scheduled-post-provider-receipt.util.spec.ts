import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import { PostProviderPublishReceiptStatus } from '@genfeedai/contracts';
import {
  claimProviderPublishAttempt,
  renewProviderPublishAttempt,
} from '@workers/services/scheduled-post-provider-receipt.util';

const STARTED = new Date('2026-12-26T09:00:00.000Z');
const NOW = new Date('2026-12-27T09:00:00.000Z');
const POST = { id: 'post-1', organizationId: 'org-1' } as unknown as PostEntity;
const { RELEASED, UNCERTAIN } = PostProviderPublishReceiptStatus;

/** One receipt row that takes every update it is given. */
function receipt() {
  const row = { attemptStartedAt: STARTED };
  const prisma = {
    postProviderPublishReceipt: {
      updateMany: async ({ data }: { data: object }) => {
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  } as unknown as Parameters<typeof claimProviderPublishAttempt>[0];
  const takeOver = (status: PostProviderPublishReceiptStatus) =>
    claimProviderPublishAttempt(
      prisma,
      POST,
      { attemptToken: 'token', receiptId: 'receipt-1', status },
      'execution-1',
      NOW,
    );
  return { prisma, row, takeOver };
}

describe('when a taken over attempt started', () => {
  it('is kept for an unconfirmed send until the provider is called again', async () => {
    const { prisma, row, takeOver } = receipt();

    const attempt = await takeOver(UNCERTAIN);
    expect(row.attemptStartedAt).toEqual(STARTED);

    if (!attempt) throw new Error('The attempt was not taken over');
    await renewProviderPublishAttempt(prisma, POST, attempt, true, NOW);
    expect(row.attemptStartedAt).toEqual(NOW);
  });

  it('is now for a released attempt, which sent nothing', async () => {
    const { row, takeOver } = receipt();

    await takeOver(RELEASED);

    expect(row.attemptStartedAt).toEqual(NOW);
  });
});
