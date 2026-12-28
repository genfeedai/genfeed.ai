import { expect, request } from '@playwright/test';
import {
  ONBOARDING_STARTER_OFFER,
  ONBOARDING_STARTER_PACK,
} from '../../../../packages/pricing/src/checkout-offers';
import { apiGet, apiPost, type TwinUser } from './session';

/** The plan every twin user buys: the twin catalog's Pro monthly price. */
const PRO_MONTHLY = 'price_twinProMonthly';
/** What the onboarding's Pay $5 button sends. */
export const STARTER_CHECKOUT = {
  offer: ONBOARDING_STARTER_OFFER,
  quantity: ONBOARDING_STARTER_PACK.credits,
  stripePriceId: 'price_twinPayg',
};
export const CHECKOUT_HOST = 'https://checkout.stripe.com';
export const STRIPE_API_HOST = 'https://api.stripe.com';

interface CheckoutResponse {
  data: { attributes: { url: string } };
}

interface CreditsResponse {
  data: { planLimit: number; total: number };
}

export interface TwinEvents {
  data: { data: { object: { id: string } }; id: string; type: string }[];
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
export async function twinRequest() {
  return await request.newContext({
    ignoreHTTPSErrors: true,
    proxy: { server: proxyServer() },
  });
}

export async function twinEvents(
  twin: Awaited<ReturnType<typeof twinRequest>>,
): Promise<TwinEvents> {
  return (await (
    await twin.get(`${STRIPE_API_HOST}/__twin/events`)
  ).json()) as TwinEvents;
}

export async function credits(
  user: TwinUser,
): Promise<CreditsResponse['data']> {
  return (await apiGet<CreditsResponse>('/subscriptions/current/credits', user))
    .data;
}

export async function startCheckout(
  user: TwinUser,
  checkout: { stripePriceId: string } = { stripePriceId: PRO_MONTHLY },
): Promise<string> {
  const session = await apiPost<CheckoutResponse>(
    '/services/stripe/checkout',
    user,
    checkout,
  );
  const { url } = session.data.attributes;
  expect(url).toContain(`${CHECKOUT_HOST}/c/pay/`);
  return url;
}

/**
 * Delivers a paid checkout's webhook a second time and returns once the API has
 * answered it, so credits read next are read after the handler saw the repeat.
 */
export async function deliverCheckoutAgain(
  twin: Awaited<ReturnType<typeof twinRequest>>,
  payUrl: string,
): Promise<void> {
  const completed = (await twinEvents(twin)).data.find(
    (event) =>
      event.type === 'checkout.session.completed' &&
      payUrl.endsWith(`/${event.data.object.id}`),
  );
  expect(completed).toBeDefined();
  const deliveries = async () =>
    (await twinEvents(twin)).deliveries.filter(
      (delivery) => delivery.eventId === completed?.id,
    ).length;
  const first = await deliveries();
  expect(first).toBeGreaterThan(0);
  const redelivery = await twin.post(
    `${STRIPE_API_HOST}/__twin/events/${completed?.id}/redeliver`,
  );
  expect(redelivery.ok()).toBe(true);
  await expect.poll(deliveries, { timeout: 30000 }).toBeGreaterThan(first);
}

/** Pays for the plan at the twin's checkout and waits for the credits to land. */
export async function buyPlan(user: TwinUser): Promise<void> {
  const before = await credits(user);
  const twin = await twinRequest();
  const paid = await twin.post(`${await startCheckout(user)}/complete`, {
    maxRedirects: 0,
  });
  expect(paid.status()).toBeLessThan(400);
  await twin.dispose();
  await expect
    .poll(async () => (await credits(user)).total, { timeout: 30000 })
    .toBeGreaterThan(before.total);
}
