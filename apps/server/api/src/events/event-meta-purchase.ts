import { createHash } from 'node:crypto';
import { normalizeEventEmail } from '@api/events/event-email.util';
import {
  DEFAULT_EVENT_LOCALE,
  EVENT_LOCALES,
} from '@api/events/event-locale.util';
import { readMetaConsent } from '@api/events/event-meta-consent';
import { FILM_TIERS, isEventSlug } from '@genfeedai/contracts/constants';
import {
  META_GRAPH_API_VERSION,
  META_GRAPH_URL,
} from '@genfeedai/integrations';
import type { EventOrder, EventOrderCheckout } from '@genfeedai/prisma';
import { safeFetch } from '@libs/security/destination-guard';
import { traced } from '@libs/tracing/traced';

type PurchaseCheckout = Pick<
  EventOrderCheckout,
  'metaConsent' | 'paidAt' | 'filmTier'
> & {
  order: Pick<EventOrder, 'id' | 'slug' | 'currency' | 'locale' | 'email'>;
};

// Never use a request URL, referrer, Stripe session, private link or attribution
// here. Even the locale and product names come from a closed list.
export function buildMetaPurchase(
  checkout: PurchaseCheckout,
  amountCents: number,
) {
  const { order, paidAt } = checkout;
  const consent = readMetaConsent(checkout.metaConsent);
  if (!consent || !paidAt || !isEventSlug(order.slug)) return null;
  if (order.currency !== 'usd' && order.currency !== 'eur') return null;
  const locale = EVENT_LOCALES.find((key) => key === order.locale);
  const prefix = locale && locale !== DEFAULT_EVENT_LOCALE ? `/${locale}` : '';
  const tier = FILM_TIERS.find((key) => key === checkout.filmTier);
  if (checkout.filmTier && !tier) return null;
  return {
    action_source: 'website',
    event_name: 'Purchase',
    event_time: Math.floor(paidAt.getTime() / 1000),
    event_id: `event-purchase-${order.id}`,
    event_source_url: `https://genfeed.ai${prefix}/${order.slug}`,
    custom_data: {
      value: amountCents / 100,
      currency: order.currency.toUpperCase(),
      content_name: order.slug,
      content_category: tier ? `film-${tier}` : 'photo-pack',
    },
    user_data: {
      em: [
        createHash('sha256')
          .update(normalizeEventEmail(order.email))
          .digest('hex'),
      ],
      fbp: consent.fbp,
      fbc: consent.fbc,
      client_ip_address: consent.ip,
      client_user_agent: consent.userAgent,
    },
  };
}

export const sendMetaPurchase = traced(
  'sendMetaPurchase',
  async (
    event: NonNullable<ReturnType<typeof buildMetaPurchase>>,
    pixelId: string,
    token: string,
    testCode?: string,
  ) => {
    const response = await safeFetch(
      `${META_GRAPH_URL}/${META_GRAPH_API_VERSION}/${pixelId}/events`,
      {
        method: 'POST',
        redirect: 'manual',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          data: [event],
          test_event_code: testCode || undefined,
        }),
        signal: AbortSignal.timeout(10_000),
      },
      { allowedOrigins: [META_GRAPH_URL], allowedSchemes: ['https:'] },
    );
    // Provider errors can echo matching data. Only the status belongs in BullMQ.
    if (!response.ok)
      throw new Error(`Meta purchase failed (HTTP ${response.status})`);
  },
);
