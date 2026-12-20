import type { StripeInvoice } from '@api/services/integrations/stripe/services/stripe.service';
import type Stripe from 'stripe';

export type StripeWebhookEvent = {
  data: { object: unknown };
  type: string;
};

export type StripeMetadata = Record<string, string>;

export type StripeRecurringInterval = 'day' | 'week' | 'month' | 'year';

type AttributionUtm = {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
};

export type AttributionMetadata = {
  sourceContentId?: string;
  sourceContentType?: string;
  sourcePlatform?: string;
  sourceLinkId?: string;
  sessionId?: string;
  utm?: AttributionUtm;
};

export type MetadataParseWarning = (
  key: string,
  reason: string | undefined,
) => void;

export function getEmailDomainForLog(
  email: string | null | undefined,
): string | undefined {
  const domain = email?.split('@')[1]?.trim().toLowerCase();
  return domain || undefined;
}

export function getEmailLogMetadata(email: string | null | undefined): {
  emailDomain?: string;
} {
  const emailDomain = getEmailDomainForLog(email);
  return emailDomain ? { emailDomain } : {};
}

/**
 * Stripe SDK v22 moved the invoice→subscription link to
 * `invoice.parent.subscription_details.subscription`; the pre-v22
 * top-level `invoice.subscription` is kept as a fallback for replayed
 * historical events. The value may also arrive as an expanded object.
 */
export function extractInvoiceSubscriptionId(
  invoice: Stripe.Invoice,
): string | undefined {
  const parentPath = (
    invoice as unknown as {
      parent?: {
        subscription_details?: { subscription?: string | { id?: string } };
      };
    }
  ).parent?.subscription_details?.subscription;
  const legacyPath = (
    invoice as unknown as { subscription?: string | { id?: string } }
  ).subscription;

  const candidate = parentPath ?? legacyPath;

  if (typeof candidate === 'string' && candidate.length > 0) {
    return candidate;
  }

  if (candidate && typeof candidate === 'object' && candidate.id) {
    return candidate.id;
  }

  return undefined;
}

/**
 * The period a subscription invoice pays for. Stripe's invoice-level dates
 * say when items could be added, which for a renewal is the period that just
 * ended, so this reads the subscription's own line. Proration lines cover part
 * of a period and are skipped.
 */
export function extractInvoiceServicePeriod(
  invoice: StripeInvoice,
  stripeSubscriptionId: string,
): { end: Date; start: Date } | undefined {
  const [latest] = (invoice.lines?.data ?? [])
    .filter((line) => {
      const details = line.parent?.subscription_item_details;
      return (
        details?.subscription === stripeSubscriptionId &&
        !details.proration &&
        line.period.end > line.period.start
      );
    })
    .sort((a, b) => b.period.end - a.period.end);
  return latest
    ? {
        end: new Date(latest.period.end * 1000),
        start: new Date(latest.period.start * 1000),
      }
    : undefined;
}

export function extractInvoiceSubscriptionMetadata(
  invoice: StripeInvoice,
): Record<string, string> | undefined {
  return (
    invoice as unknown as {
      parent?: {
        subscription_details?: { metadata?: Record<string, string> };
      };
    }
  ).parent?.subscription_details?.metadata;
}

export function buildCombinedMetadata(
  metadata: StripeMetadata,
  onParseWarning: MetadataParseWarning,
): Record<string, string> {
  const combined: Record<string, string> = {};

  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value === 'string' && value.trim().length > 0) {
      combined[key] = value;
    }
  }

  // Parse JSON attribution payload if present
  const jsonPayloadKey = Object.keys(combined).find((key) =>
    ['subscriptionAttribution', 'attribution'].includes(key),
  );

  if (jsonPayloadKey) {
    try {
      const parsed = JSON.parse(combined[jsonPayloadKey]);
      if (parsed && typeof parsed === 'object') {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === 'string' && value.trim().length > 0) {
            combined[key] = value;
          }
        }
      }
    } catch (error) {
      onParseWarning(jsonPayloadKey, (error as Error)?.message);
    }
  }

  return combined;
}

export function extractAttributionMetadata(
  metadata: StripeMetadata | null | undefined,
  onParseWarning: MetadataParseWarning,
): AttributionMetadata {
  if (!metadata) {
    return {};
  }

  const combined = buildCombinedMetadata(metadata, onParseWarning);

  const getValue = (...keys: string[]): string | undefined => {
    const foundKey = keys.find((k) => combined[k]);
    return foundKey ? combined[foundKey] : undefined;
  };

  const utm = {
    campaign: getValue('utm_campaign', 'utmCampaign'),
    content: getValue('utm_content', 'utmContent'),
    medium: getValue('utm_medium', 'utmMedium'),
    source: getValue('utm_source', 'utmSource'),
  };

  const sanitizedUtm = Object.fromEntries(
    Object.entries(utm).filter(([, value]) => Boolean(value)),
  );

  return {
    sessionId: getValue('sessionId', 'session_id', 'trackingSessionId'),
    sourceContentId: getValue(
      'sourceContentId',
      'contentId',
      'source_content_id',
    ),
    sourceContentType: getValue(
      'sourceContentType',
      'contentType',
      'source_content_type',
    ),
    sourceLinkId: getValue('sourceLinkId', 'linkId', 'source_link_id'),
    sourcePlatform: getValue('sourcePlatform', 'platform', 'source_platform'),
    utm: Object.keys(sanitizedUtm).length
      ? (sanitizedUtm as AttributionUtm)
      : undefined,
  };
}
