import { HttpsProxyAgent } from 'https-proxy-agent';

export type ProxyEnvironment = Readonly<Record<string, string | undefined>>;

const NO_PROXY_SEPARATOR = /[\s,]+/u;
const LEADING_DOT = /^\./u;
const PORT_SUFFIX = /:\d+$/u;

function readVariable(
  environment: ProxyEnvironment,
  name: string,
): string | undefined {
  const value = environment[name] ?? environment[name.toLowerCase()];
  return value !== undefined && value !== '' ? value : undefined;
}

function isExcluded(host: string, noProxy: string | undefined): boolean {
  if (noProxy === undefined) {
    return false;
  }
  const hostname = host.toLowerCase().replace(PORT_SUFFIX, '');
  return noProxy
    .split(NO_PROXY_SEPARATOR)
    .filter(Boolean)
    .some((entry) => {
      if (entry === '*') {
        return true;
      }
      const suffix = entry.toLowerCase().replace(LEADING_DOT, '');
      return hostname === suffix || hostname.endsWith(`.${suffix}`);
    });
}

/**
 * An HTTPS agent that sends a call through the proxy named by `HTTPS_PROXY`,
 * for an SDK that ignores Node's own proxy support (Stripe, grammY, AWS).
 *
 * It follows Node's switch: only when `NODE_USE_ENV_PROXY=1` is set, and not
 * for a host listed in `NO_PROXY`. Otherwise it returns `undefined` and the
 * SDK is built exactly as before. The CA that signs the proxy's certificates
 * comes from `NODE_EXTRA_CA_CERTS`, which Node reads at start.
 */
export function createEnvProxyAgent(
  targetHost: string,
  environment: ProxyEnvironment = process.env,
): HttpsProxyAgent<string> | undefined {
  if (readVariable(environment, 'NODE_USE_ENV_PROXY') !== '1') {
    return undefined;
  }
  const proxyUrl = readVariable(environment, 'HTTPS_PROXY');
  if (
    proxyUrl === undefined ||
    isExcluded(targetHost, readVariable(environment, 'NO_PROXY'))
  ) {
    return undefined;
  }
  return new HttpsProxyAgent(proxyUrl);
}
