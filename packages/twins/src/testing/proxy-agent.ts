import { HttpsProxyAgent } from 'https-proxy-agent';
import type { TwinsEngine } from '../engine.js';

/**
 * An HTTP agent that sends an SDK's requests through the engine and trusts its
 * test CA, for SDKs that ignore the proxy environment (Stripe, grammY, AWS).
 * The CA goes in the agent's options, which reach the TLS handshake with the
 * provider host; the constructor's options reach only the proxy connection.
 */
export function createProxyAgent(
  engine: Pick<TwinsEngine, 'proxyUrl' | 'caCertificate'>,
): HttpsProxyAgent<string> {
  const agent = new HttpsProxyAgent(engine.proxyUrl);
  agent.options.ca = engine.caCertificate;
  return agent;
}
