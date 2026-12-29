import { createEnvProxyAgent } from '@libs/utils/env-proxy-agent.util';
import type Stripe from 'stripe';

/**
 * The one place the Stripe client is built. The SDK ignores `HTTPS_PROXY`, so
 * the agent is passed when Node's proxy support is on and the provider twins
 * (#12039) answer in place of Stripe; otherwise the client is built as before.
 *
 * The SDK is required here, on the first client, so that a process that never
 * takes a payment does not hold it in memory.
 */
export function createStripeClient(
  secretKey: string,
  apiVersion: Stripe.LatestApiVersion,
): Stripe {
  const StripeSdk = require('stripe') as typeof Stripe;
  return new StripeSdk(secretKey, {
    apiVersion,
    httpAgent: createEnvProxyAgent('api.stripe.com'),
  });
}
