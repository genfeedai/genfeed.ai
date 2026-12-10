import { withInterviewAnswerLock } from './brand-interview-answer.util';

it('keeps database capacity available for canonical brand writes during concurrent answers', async () => {
  const capacity = 3;
  let heldConnections = 0;
  const prisma = {
    $transaction: async (
      save: (transaction: {
        $queryRaw: () => Promise<{ isLocked: boolean }[]>;
      }) => Promise<string>,
    ) => {
      if (heldConnections === capacity)
        throw new Error('No database connection available');
      heldConnections += 1;
      try {
        await Promise.resolve();
        return await save({ $queryRaw: async () => [{ isLocked: true }] });
      } finally {
        heldConnections -= 1;
      }
    },
  };
  const receipts = Array.from({ length: 10 }, (_, index) => `answer-${index}`);
  const saved = await Promise.all(
    receipts.map((receipt) =>
      withInterviewAnswerLock(prisma as never, 'org-1', receipt, async () => {
        if (heldConnections === capacity)
          throw new Error('Canonical brand write has no connection');
        return receipt;
      }),
    ),
  );
  expect(saved).toEqual(receipts);
  expect(heldConnections).toBe(0);
});
