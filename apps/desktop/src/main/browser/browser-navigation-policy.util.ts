import { BlockList, isIP } from 'node:net';
import { isHostWithin, normalizeHost } from './browser-sites.util';

const LOCAL_HOST_SUFFIXES = [
  'home.arpa',
  'internal',
  'lan',
  'local',
  'localhost',
];
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const IPV6_BRACKETS_PATTERN = /^\[|\]$/g;

const PRIVATE_ADDRESSES = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  PRIVATE_ADDRESSES.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 96],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  PRIVATE_ADDRESSES.addSubnet(network, prefix, 'ipv6');
}

export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return false;
  return PRIVATE_ADDRESSES.check(address, version === 6 ? 'ipv6' : 'ipv4');
}

/** An address on the public web, or null. */
export function parsePublicWebUrl(rawUrl: string): URL | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const host = normalizeHost(url.hostname);
  const address = host.replace(IPV6_BRACKETS_PATTERN, '');
  if (isIP(address)) return isPrivateAddress(address) ? null : url;
  if (!host.includes('.')) return null;
  return LOCAL_HOST_SUFFIXES.some((suffix) => isHostWithin(host, suffix))
    ? null
    : url;
}

/** What someone typed in the address bar, or an agent asked for. */
export function parseBrowserAddress(address: string): URL | null {
  const trimmed = address.trim();
  if (!trimmed) return null;
  return parsePublicWebUrl(
    URL_SCHEME_PATTERN.test(trimmed) ? trimmed : `https://${trimmed}`,
  );
}

/**
 * The Google login YouTube needs also opens Gmail, Drive and the account
 * pages. The user may open those in the panel; the agent may not read or use
 * them.
 */
export function isAgentPage(rawUrl: string): boolean {
  const url = parsePublicWebUrl(rawUrl);
  if (!url) return false;
  const host = normalizeHost(url.hostname);
  return !isHostWithin(host, 'google.com') && !isHostWithin(host, 'gmail.com');
}
