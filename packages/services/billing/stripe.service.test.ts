import { SubscriptionStatus } from '@genfeedai/contracts';
import type { IAuthPublicData } from '@genfeedai/contracts/interfaces';
import { resourceDocument } from '@services/__mocks__/http.mock';
import { installFakeHttpRoutes } from '@services/__mocks__/http-routes.fake';
import { StripeService } from '@services/billing/stripe.service';
import { describe, expect, it } from 'vitest';

const service = new StripeService('stripe-token');

describe('StripeService', () => {
  it('opens the billing portal, returning to the given page', async () => {
    installFakeHttpRoutes(service, {
      'GET /portal': resourceDocument({ url: 'https://billing/default' }),
      'GET /portal?returnPath=%2Facme%2Fbilling': resourceDocument({
        url: 'https://billing/acme',
      }),
    });

    expect((await service.getPortalUrl('/acme/billing')).url).toBe(
      'https://billing/acme',
    );
    expect((await service.getPortalUrl()).url).toBe('https://billing/default');
  });

  it.each([
    [SubscriptionStatus.ACTIVE, true],
    [SubscriptionStatus.PAST_DUE, false],
    [undefined, false],
  ])('treats a %s subscription as active: %s', (status, isActive) => {
    expect(
      StripeService.isSubscriptionActive({
        stripeSubscriptionStatus: status,
      } as IAuthPublicData),
    ).toBe(isActive);
  });
});
