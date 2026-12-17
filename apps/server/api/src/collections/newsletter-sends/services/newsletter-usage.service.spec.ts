import { NewsletterUsageService } from '@api/collections/newsletter-sends/services/newsletter-usage.service';
import { OrganizationPaidAccessService } from '@api/common/subscriptions/organization-paid-access.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  hasOrganizationBilling: () => true,
}));

describe('NewsletterUsageService', () => {
  it.each([
    { plan: 'free', subscriberLimit: 1000, emailLimit: 5000 },
    { plan: 'paid', subscriberLimit: 100000, emailLimit: 1000000 },
  ])(
    'enforces the $plan Cloud caps at their boundaries',
    async ({ plan, subscriberLimit, emailLimit }) => {
      const prisma = asPrismaService({
        brandSubscriber: { count: async () => subscriberLimit - 1 },
        newsletterSendRecipient: { count: async () => emailLimit - 1 },
      });
      const paidAccess = new OrganizationPaidAccessService(
        prisma,
        createMockLogger(),
      );
      vi.spyOn(paidAccess, 'hasPaidSubscription').mockResolvedValue(
        plan === 'paid',
      );
      const usage = new NewsletterUsageService(prisma, paidAccess);
      await expect(
        usage.assertSubscriberCapacity('org-1', 1),
      ).resolves.toBeUndefined();
      await expect(
        usage.assertSendCapacity('org-1', 1),
      ).resolves.toBeUndefined();
      await expect(
        usage.assertSubscriberCapacity('org-1', 2),
      ).rejects.toMatchObject({
        response: { code: 'NEWSLETTER_SUBSCRIBER_LIMIT' },
      });
      await expect(usage.assertSendCapacity('org-1', 2)).rejects.toMatchObject({
        response: { code: 'NEWSLETTER_SEND_LIMIT' },
      });
    },
  );
});
