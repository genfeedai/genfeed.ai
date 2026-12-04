import { createEnvProxyAgent } from '@libs/utils/env-proxy-agent.util';
import Stripe from 'stripe';

/**
 * The one place the Stripe client is built. The SDK ignores `HTTPS_PROXY`, so
 * the agent is passed when Node's proxy support is on and the provider twins
 * (#12039) answer in place of Stripe; otherwise the client is built as before.
 */
export function createStripeClient(
  secretKey: string,
  apiVersion: Stripe.LatestApiVersion,
): Stripe {
  return new Stripe(secretKey, {
    apiVersion,
    httpAgent: createEnvProxyAgent('api.stripe.com'),
  });
}
