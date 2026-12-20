import type { Twin } from './twin.js';
import { createBeatApiTwin } from './twins/beatapi/index.js';
import { createDeviceCheckTwin } from './twins/device-check/index.js';
import { createExpoPushTwin } from './twins/expo-push/index.js';
import { createFliqTwin } from './twins/fliq/index.js';
import { createLlmTwin } from './twins/llm/index.js';
import { createMessengerTwin } from './twins/messenger/index.js';
import { createNewsFeedsTwin } from './twins/news-feeds/index.js';
import { createReplicateTwin } from './twins/replicate/index.js';
import { createSearchConsoleTwin } from './twins/search-console/index.js';
import {
  CDN_HOST,
  createStorageTwin,
  MEDIA_PREFIX,
  type StorageFixture,
} from './twins/storage/index.js';
import { DEFAULT_STRIPE_PRICES } from './twins/stripe/default-catalog.js';
import { createStripeTwin } from './twins/stripe/index.js';
import { createTurnstileTwin } from './twins/turnstile/index.js';
import { createTwilioTwin } from './twins/twilio/index.js';
import { createVoyagerTwin } from './twins/voyager/index.js';

export interface ProviderTwinConfig {
  /** Origin of the API the twins send webhooks to, for example `http://127.0.0.1:3010`. */
  apiOrigin: string;
  /** Value of the API's `STRIPE_WEBHOOK_SIGNING_SECRET`. */
  stripeWebhookSecret: string;
  /** Value of the API's `REPLICATE_WEBHOOK_SIGNING_SECRET`: `whsec_` plus base64. */
  replicateWebhookSecret: string;
  /** Origin the CDN is served on, which the files service trusts for downloads. */
  cdnOrigin?: string;
  /** Files the CDN bucket starts with, under `twin-media/`. */
  mediaFixtures?: readonly StorageFixture[];
}

/** The files service downloads directly from this origin, outside the proxy. */
export function localCdn(port: number) {
  return {
    listener: { host: CDN_HOST, https: true, port, twin: 'storage' },
    origin: `https://localhost:${port}`,
  };
}

/**
 * Every provider twin `bun run twins` starts. Each twin issue of the epic
 * (#12039) adds its twin here, with the hosts it serves.
 */
export function createProviderTwins(config: ProviderTwinConfig): Twin[] {
  return [
    createStripeTwin({
      prices: DEFAULT_STRIPE_PRICES,
      webhookSecret: config.stripeWebhookSecret,
      webhookUrl: `${config.apiOrigin}/v1/webhooks/stripe/callback`,
    }),
    createLlmTwin(),
    createReplicateTwin({
      ...(config.cdnOrigin
        ? { outputBase: `${config.cdnOrigin}/${MEDIA_PREFIX}` }
        : {}),
      webhookSecret: config.replicateWebhookSecret,
    }),
    createStorageTwin({ fixtures: config.mediaFixtures ?? [] }),
    createBeatApiTwin(
      config.cdnOrigin
        ? { outputBase: `${config.cdnOrigin}/${MEDIA_PREFIX}` }
        : {},
    ),
    createFliqTwin(
      config.cdnOrigin
        ? { outputBase: `${config.cdnOrigin}/${MEDIA_PREFIX}` }
        : {},
    ),
    createNewsFeedsTwin(),
    createSearchConsoleTwin(),
    createDeviceCheckTwin(),
    createExpoPushTwin(),
    createTurnstileTwin(),
    createMessengerTwin(),
    createTwilioTwin(),
    createVoyagerTwin(
      config.cdnOrigin
        ? { outputBase: `${config.cdnOrigin}/${MEDIA_PREFIX}` }
        : {},
    ),
  ];
}
