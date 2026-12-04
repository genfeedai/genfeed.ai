import { expect, request, test } from '@playwright/test';
import { apiGet, apiPost, signUpTwinUser, type TwinUser } from './session';

const PRO_MONTHLY = 'price_twinProMonthly';
const CHECKOUT_HOST = 'https://checkout.stripe.com';
const STRIPE_API_HOST = 'https://api.stripe.com';

interface CheckoutResponse {
  data: { attributes: { url: string } };
}

interface CreditsResponse {
  data: { planLimit: number; total: number };
}

interface TwinEvents {
  data: { id: string; type: string }[];
  deliveries: { eventId: string; status: number | null }[];
}

function proxyServer(): string {
  const url = process.env.TWINS_PROXY_URL;
  if (!url) {
    throw new Error(
      'TWINS_PROXY_URL is not set. Use `bun run test:e2e:twins`.',
    );
  }
  return url;
}

/** Talks to the twins the way the app does: through the proxy, with its CA. */
async function twinRequest() {
  return await request.newContext({
    ignoreHTTPSErrors: true,
    proxy: { server: proxyServer() },
  });
}

async function twinEvents(
  twin: Awaited<ReturnType<typeof twinRequest>>,
): Promise<TwinEvents> {
  return (await (
    await twin.get(`${STRIPE_API_HOST}/__twin/events`)
  ).json()) as TwinEvents;
}

async function credits(user: TwinUser): Promise<CreditsResponse['data']> {
  return (await apiGet<CreditsResponse>('/subscriptions/current/credits', user))
    .data;
}

async function startCheckout(user: TwinUser): Promise<string> {
  const session = await apiPost<CheckoutResponse>(
    '/services/stripe/checkout',
    user,
    { stripePriceId: PRO_MONTHLY },
  );
  const { url } = session.data.attributes;
  expect(url).toContain(`${CHECKOUT_HOST}/c/pay/`);
  return url;
}

test.describe('Provider twins — buying a plan through the Stripe twin', () => {
  test('a paid checkout ends with credits granted once, even when its webhook is delivered twice', async () => {
    const user = await signUpTwinUser();
    const before = await credits(user);
    const twin = await twinRequest();

    const payUrl = await startCheckout(user);
    const paid = await twin.post(`${payUrl}/complete`, { maxRedirects: 0 });
    expect(paid.status()).toBeLessThan(400);

    await expect
      .poll(async () => (await credits(user)).total, { timeout: 30000 })
      .toBeGreaterThan(before.total);
    const granted = await credits(user);
    expect(granted.planLimit).toBeGreaterThan(0);

    const events = await twinEvents(twin);
    const completed = events.data.find(
      (event) => event.type === 'checkout.session.completed',
    );
    expect(completed).toBeDefined();
    const deliveriesOf = (all: TwinEvents) =>
      all.deliveries.filter((delivery) => delivery.eventId === completed?.id)
        .length;
    expect(deliveriesOf(events)).toBeGreaterThan(0);
    const firstDeliveries = deliveriesOf(events);

    const redelivery = await twin.post(
      `${STRIPE_API_HOST}/__twin/events/${completed?.id}/redeliver`,
    );
    expect(redelivery.ok()).toBe(true);
    // The second delivery is recorded once the API has answered it, so the
    // credits below are read after the handler has seen the duplicate.
    await expect
      .poll(async () => deliveriesOf(await twinEvents(twin)), {
        timeout: 30000,
      })
      .toBeGreaterThan(firstDeliveries);
    expect((await credits(user)).total).toBe(granted.total);
    await twin.dispose();
  });

  test('a declined card grants nothing', async () => {
    const user = await signUpTwinUser();
    const before = await credits(user);
    const twin = await twinRequest();

    const payUrl = await startCheckout(user);
    const eventsBefore = (await twinEvents(twin)).data.length;
    const declined = await twin.post(`${payUrl}/decline`, { maxRedirects: 0 });
    expect(declined.status()).toBe(402);

    // The twin reports the failure to the API; wait until it has answered each
    // event, then check that nothing but failures were raised.
    const raised = (await twinEvents(twin)).data.slice(eventsBefore);
    expect(raised.length).toBeGreaterThan(0);
    expect(raised.filter((event) => !event.type.includes('failed'))).toEqual(
      [],
    );
    await expect
      .poll(
        async () => {
          const { deliveries } = await twinEvents(twin);
          return raised.every((event) =>
            deliveries.some((delivery) => delivery.eventId === event.id),
          );
        },
        { timeout: 30000 },
      )
      .toBe(true);
    const after = await credits(user);
    expect(after.total).toBe(before.total);
    expect(after.planLimit).toBe(before.planLimit);
    await twin.dispose();
  });
});
