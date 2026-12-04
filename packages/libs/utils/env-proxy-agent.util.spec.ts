import { describe, expect, it } from 'vitest';
import { createEnvProxyAgent } from './env-proxy-agent.util';

const PROXY = 'http://127.0.0.1:8899';

describe('createEnvProxyAgent', () => {
  it('returns nothing when no proxy variable is set', () => {
    expect(createEnvProxyAgent('api.stripe.com', {})).toBeUndefined();
  });

  it('returns nothing when Node proxy support is off, even with HTTPS_PROXY set', () => {
    expect(
      createEnvProxyAgent('api.stripe.com', { HTTPS_PROXY: PROXY }),
    ).toBeUndefined();
  });

  it('returns an agent for the proxy when Node proxy support is on', () => {
    const agent = createEnvProxyAgent('api.stripe.com', {
      HTTPS_PROXY: PROXY,
      NODE_USE_ENV_PROXY: '1',
    });

    expect(agent?.proxy.href).toBe(`${PROXY}/`);
  });

  it('reads the lowercase variable names too', () => {
    const agent = createEnvProxyAgent('api.stripe.com', {
      https_proxy: PROXY,
      NODE_USE_ENV_PROXY: '1',
    });

    expect(agent?.proxy.href).toBe(`${PROXY}/`);
  });

  it.each([
    ['api.stripe.com', 'api.stripe.com'],
    ['api.stripe.com', '.stripe.com'],
    ['api.stripe.com', 'localhost, stripe.com'],
    ['api.stripe.com:443', 'stripe.com'],
    ['api.stripe.com', '*'],
  ])('skips %s when NO_PROXY is %s', (host, noProxy) => {
    expect(
      createEnvProxyAgent(host, {
        HTTPS_PROXY: PROXY,
        NO_PROXY: noProxy,
        NODE_USE_ENV_PROXY: '1',
      }),
    ).toBeUndefined();
  });

  it('does not skip a host that only ends in the same letters', () => {
    expect(
      createEnvProxyAgent('api.notstripe.com', {
        HTTPS_PROXY: PROXY,
        NO_PROXY: 'stripe.com',
        NODE_USE_ENV_PROXY: '1',
      }),
    ).toBeDefined();
  });
});
