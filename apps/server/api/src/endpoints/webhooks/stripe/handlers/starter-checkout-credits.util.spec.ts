import { resolveOrganizationCheckoutCredits } from '@api/endpoints/webhooks/stripe/handlers/starter-checkout-credits.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { stripeWebhookWorld } from '@api-test/fixtures/stripe-webhook.world';
import { describe, expect, it, vi } from 'vitest';

const neverPaid = vi.hoisted(() => ({ value: true }));
vi.mock(
  '@api/collections/credits/services/never-paid-state.util',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/collections/credits/services/never-paid-state.util')
    >()),
    readIsNeverPaid: async () => neverPaid.value,
  }),
);

const starter = (metadata: Record<string, string> = {}) => ({
  amount_subtotal: 500,
  currency: 'usd',
  id: 'cs_starter',
  metadata: { credits: '1000', offer: 'onboarding-starter', ...metadata },
  payment_status: 'paid',
});

function resolve(session: ReturnType<typeof starter>) {
  const logger = { warn: vi.fn() };
  const credits = resolveOrganizationCheckoutCredits(
    {
      logger,
      prisma: {} as PrismaService,
      support: stripeWebhookWorld().support,
    },
    session,
    'org_1',
  );
  return { credits, logger };
}

describe('resolveOrganizationCheckoutCredits', () => {
  it('grants the bonus to an organization that never paid', async () => {
    neverPaid.value = true;
    const { credits, logger } = resolve(starter());
    await expect(credits).resolves.toBe(1_000);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('grants only what was paid once the organization already paid', async () => {
    neverPaid.value = false;
    const { credits, logger } = resolve(starter());
    await expect(credits).resolves.toBe(500);
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
