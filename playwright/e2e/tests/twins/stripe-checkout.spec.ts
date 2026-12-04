import { expect, test } from '@playwright/test';
import { signUpTwinUser } from './session';
import {
  credits,
  STRIPE_API_HOST,
  startCheckout,
  type TwinEvents,
  twinEvents,
  twinRequest,
} from './stripe';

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
