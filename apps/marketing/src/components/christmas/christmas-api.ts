import type { FilmPet } from '@genfeedai/contracts/api-types/contracts/event-film-pet.contract';
import {
  EVENT_PAGES,
  type EventFilmView,
  type EventPageConfig,
  type EventSlug,
  type FilmAddon,
  type FilmFormat,
  type FilmRecipient,
  type FilmTier,
  type FilmType,
} from '@genfeedai/contracts/constants';
import { EnvironmentService } from '@services/core/environment.service';
import { parseJsonResponse } from '@website-src/api/parse-json-response';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';

/** One event only for now. The routes take the slug so the next season reuses them. */
export const CHRISTMAS_SLUG: EventSlug = 'christmas';

/** Where the visitor came from; every field is optional and sent as it was in the URL. */
export interface EventAttribution {
  fbclid?: string;
  gclid?: string;
  landingUrl?: string;
  ref?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmMedium?: string;
  utmSource?: string;
  utmTerm?: string;
}

export type EventOrderStatus =
  | 'failed'
  | 'generating'
  | 'paid'
  | 'pending'
  | 'ready';

export interface EventOrderImage {
  height: number;
  url: string;
  width: number;
}

/** A photo that did not come out; `canRegenerate` is whether a free retry is open for it. */
export interface EventOrderFailedImage {
  canRegenerate: boolean;
  id: string;
  kind: 'photo' | 'unknown';
}

export interface EventOrderLook {
  failed: EventOrderFailedImage[];
  images: EventOrderImage[];
  key: string;
  label: string;
}

/** What `GET public/events/orders/:token` returns. The image URLs are signed and short lived. */
export interface EventOrderView {
  emailMasked: string;
  expiresAt: string;
  looks: EventOrderLook[];
  photoCount: number;
  slug: EventSlug;
  status: EventOrderStatus;
}

/** One photo of a checkout while it is made: the signed URL appears when it is ready. */
export interface EventCheckoutPhoto {
  height: number | null;
  lookKey: string;
  position: number;
  status: 'failed' | 'pending' | 'ready' | 'running';
  url?: string;
  width: number | null;
}

export interface EventCheckoutSession {
  emailMasked?: string;
  photos?: EventCheckoutPhoto[];
  status: EventOrderStatus;
}

/** A failed call, with the HTTP status so a page can tell "not found" from "try again". */
export class EventApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'EventApiError';
    this.status = status;
  }
}

function eventsUrl(path: string): string {
  return `${EnvironmentService.apiEndpoint}/public/events/${path}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Every purchase shares the consent and sign-in cookies across site and API
  // origins.
  const response = await fetch(
    eventsUrl(path),
    path.endsWith('/checkout') || path.endsWith('/looks')
      ? { ...init, credentials: 'include' }
      : init,
  );
  if (!response.ok) {
    throw new EventApiError(response.status, `Events API ${response.status}`);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  const parsed = await parseJsonResponse<T>(response);
  if (parsed === undefined) {
    throw new EventApiError(
      response.status,
      `Events API ${response.status}: invalid or empty JSON response`,
    );
  }
  return parsed;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    method,
  };
}

/**
 * Looks and prices come from the API so a price change needs no deploy. When
 * the API cannot be reached the page still renders from the shared config the
 * API itself is built on, so an ad never lands on an error.
 */
export async function fetchEventConfig(
  slug: EventSlug,
): Promise<EventPageConfig> {
  try {
    const response = await fetch(eventsUrl(slug), {
      next: { revalidate: 300 },
    });
    if (!response.ok) {
      return EVENT_PAGES[slug];
    }
    const served = await parseJsonResponse<EventPageConfig>(response);
    // An API that has not shipped per-currency prices yet serves an older shape.
    return served?.pricing?.prices?.eur && served.pricing.prices.usd
      ? served
      : EVENT_PAGES[slug];
  } catch {
    return EVENT_PAGES[slug];
  }
}

export async function uploadEventPhoto(
  photo: File,
  turnstileToken?: string,
): Promise<{ uploadId: string }> {
  const form = new FormData();
  form.append('photo', photo);
  if (turnstileToken) {
    form.append('turnstileToken', turnstileToken);
  }
  return request<{ uploadId: string }>('uploads', {
    body: form,
    method: 'POST',
  });
}

export async function startEventCheckout(input: {
  attribution: EventAttribution;
  email: string;
  locale: MarketingLocale;
  lookKeys: string[];
  photos: number;
  slug: EventSlug;
  uploadId: string;
}): Promise<{ url: string }> {
  const { slug, ...body } = input;
  return request<{ url: string }>(`${slug}/checkout`, jsonInit('POST', body));
}

export function getEventCheckoutSession(
  sessionId: string,
): Promise<EventCheckoutSession> {
  return request<EventCheckoutSession>(
    `checkout-sessions/${encodeURIComponent(sessionId)}`,
    { cache: 'no-store' },
  );
}

export function getEventOrder(token: string): Promise<EventOrderView> {
  return request<EventOrderView>(`orders/${encodeURIComponent(token)}`, {
    cache: 'no-store',
  });
}

export function addEventLooks(
  token: string,
  lookKeys: string[],
  photos: number,
  locale: MarketingLocale,
): Promise<{ url: string }> {
  return request<{ url: string }>(
    `orders/${encodeURIComponent(token)}/looks`,
    jsonInit('POST', { locale, lookKeys, photos }),
  );
}

/** A free retry of one failed photo. Refused (409) once the retries are used or the photo itself was the problem. */
export function regenerateEventPhoto(
  token: string,
  imageId: string,
): Promise<void> {
  return request<void>(
    `orders/${encodeURIComponent(token)}/images/${encodeURIComponent(imageId)}/regenerate`,
    { method: 'POST' },
  );
}

export function resendEventLink(input: {
  email: string;
  locale: MarketingLocale;
  slug: EventSlug;
  turnstileToken?: string;
}): Promise<void> {
  return request<void>('orders/resend', jsonInit('POST', input));
}

export function previewFilm(input: {
  slug: EventSlug;
  locale: MarketingLocale;
  filmType: FilmType;
  recipient: FilmRecipient;
  format: FilmFormat;
  tier: FilmTier;
  names: string[];
  answers: string[];
  pets?: FilmPet[];
  narrator?: string;
  descriptions?: string[];
  letter?: string;
  email?: string;
  photoOrderToken?: string;
  uploadIds?: string[];
  attribution?: EventAttribution;
  turnstileToken?: string;
}) {
  return request<{ token: string }>('films/preview', jsonInit('POST', input));
}
export function getFilm(token: string, sessionId?: string | null) {
  return request<EventFilmView>(
    `films/${encodeURIComponent(token)}${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ''}`,
    {
      cache: 'no-store',
    },
  );
}
export function filmCheckout(
  token: string,
  tier: FilmTier,
  addons: FilmAddon[],
) {
  return request<{ url: string }>(
    `films/${encodeURIComponent(token)}/checkout`,
    jsonInit('POST', { tier, addons }),
  );
}
export function updateFilm(
  token: string,
  change: { lines: string[] } | { position: number } | 'unsubscribe',
) {
  const action =
    change === 'unsubscribe'
      ? 'unsubscribe'
      : 'lines' in change
        ? 'approve'
        : 'regenerate';
  return request<void>(
    `films/${encodeURIComponent(token)}/${action}`,
    jsonInit('POST', typeof change === 'string' ? {} : change),
  );
}
