import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startTwins } from './engine.js';
import { MEDIA_HOST } from './media-twin.js';
import { createProviderTwins } from './registry.js';
import { readMediaFixtures } from './twins/storage/fixtures.js';
import { STRIPE_PRICE_ENVIRONMENT } from './twins/stripe/default-catalog.js';

const fixturesDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../fixtures/media',
);

const { values } = parseArgs({
  options: {
    'cdn-port': { default: '4713', type: 'string' },
    's3-port': { default: '4714', type: 'string' },
    'api-origin': { default: 'http://127.0.0.1:3010', type: 'string' },
    'control-port': { default: '0', type: 'string' },
    'proxy-port': { default: '0', type: 'string' },
    'stripe-webhook-secret': { type: 'string' },
  },
});

// Made at start so no key-shaped literal sits in source; printed below for the API.
const stripeWebhookSecret =
  values['stripe-webhook-secret'] ??
  ['whsec', randomBytes(24).toString('hex')].join('_');

// Replicate signs with a base64 key behind the `whsec_` prefix.
const replicateWebhookSecret = `whsec_${randomBytes(24).toString('base64')}`;

const cdnOrigin = `http://127.0.0.1:${values['cdn-port']}`;

const engine = await startTwins({
  controlPort: Number(values['control-port']),
  directListeners: [
    // The files service downloads only from the CDN origin it is configured
    // with, straight to the address in the URL, so the CDN needs a real port.
    {
      host: 'cdn.genfeed.ai',
      port: Number(values['cdn-port']),
      twin: 'storage',
    },
    // The AWS SDK builds its own HTTP agent, so the proxy variables do not reach
    // it; AWS_ENDPOINT_URL_S3 is the SDK's own switch for another endpoint.
    {
      host: 's3.us-west-1.amazonaws.com',
      port: Number(values['s3-port']),
      twin: 'storage',
    },
  ],
  fixturesDirectory,
  proxyPort: Number(values['proxy-port']),
  twins: createProviderTwins({
    apiOrigin: values['api-origin'],
    cdnOrigin,
    mediaFixtures: readMediaFixtures(fixturesDirectory),
    replicateWebhookSecret,
    stripeWebhookSecret,
  }),
});

console.log('Provider twins are running. Start the API and workers with:\n');
for (const [name, value] of Object.entries(engine.env)) {
  console.log(`export ${name}=${JSON.stringify(value)}`);
}
console.log(
  `export STRIPE_WEBHOOK_SIGNING_SECRET=${JSON.stringify(stripeWebhookSecret)}`,
);
console.log(
  `export REPLICATE_WEBHOOK_SIGNING_SECRET=${JSON.stringify(replicateWebhookSecret)}`,
);
console.log(`export GENFEEDAI_CDN_URL=${JSON.stringify(cdnOrigin)}`);
console.log(
  `export AWS_ENDPOINT_URL_S3=${JSON.stringify(`http://127.0.0.1:${values['s3-port']}`)}`,
);
for (const [name, priceId] of Object.entries(STRIPE_PRICE_ENVIRONMENT)) {
  console.log(`export ${name}=${JSON.stringify(priceId)}`);
}
console.log(`\nJournal:  curl ${engine.controlUrl}/journal`);
console.log(`Reset:    curl -X POST ${engine.controlUrl}/reset`);
console.log(`Media:    https://${MEDIA_HOST}/<fixture file>`);
console.log(
  'Any host without a twin answers 599 and is listed in the journal. Ctrl+C stops it.',
);

async function stop(): Promise<void> {
  await engine.close();
  process.exit(0);
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
