import { XQuoteEntitlementService } from '@api/collections/post-follow-ups/services/x-quote-entitlement.service';
import { X_QUOTE_REFUSED_CODE } from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';

describe('XQuoteEntitlementService', () => {
  it('recognizes a recent provider refusal stored on a source post', async () => {
    const targetError = { code: X_QUOTE_REFUSED_CODE };
    const service = new XQuoteEntitlementService({
      post: {
        findFirst: async ({
          where,
        }: {
          where: { targetError?: { path: string[]; equals: unknown } };
        }) => {
          const filter = where.targetError;
          return filter?.path[0] === 'code' &&
            filter.equals === targetError.code
            ? { lastAttemptAt: new Date() }
            : null;
        },
      },
      postFollowUp: { findFirst: async () => null },
    } as never);
    await expect(service.resolve()).resolves.toBe(false);
  });
});
