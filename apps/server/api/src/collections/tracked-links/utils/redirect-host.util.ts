import { isIP } from 'node:net';

const EDGE_BRACKETS_PATTERN = /^\[|\]$/g;
const IPV4_SUFFIX_PATTERN = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/;

/** Whether a host is local, private or reserved, so no link may lead to it. */
export function isBlockedRedirectHost(hostname: string): boolean {
  // Strip IPv6 brackets and any zone id before classifying the host.
  const host = hostname
    .toLowerCase()
    .replace(EDGE_BRACKETS_PATTERN, '')
    .split('%')[0];

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  ) {
    return true;
  }

  if (isIP(host) === 4) {
    return isBlockedIPv4(host);
  }

  if (isIP(host) === 6) {
    // IPv4-mapped IPv6 in dotted form (e.g. ::ffff:127.0.0.1) — re-check the
    // embedded IPv4 so loopback/private targets cannot slip through.
    const dottedV4 = host.match(IPV4_SUFFIX_PATTERN);
    if (dottedV4?.[1]) {
      return isBlockedIPv4(dottedV4[1]);
    }

    const groups = expandIPv6(host);

    // IPv4-mapped IPv6 in hex form (e.g. ::ffff:7f00:1).
    if (
      groups.slice(0, 5).every((group) => group === '0000') &&
      groups[5] === 'ffff'
    ) {
      const octets = [
        Number.parseInt(groups[6].slice(0, 2), 16),
        Number.parseInt(groups[6].slice(2), 16),
        Number.parseInt(groups[7].slice(0, 2), 16),
        Number.parseInt(groups[7].slice(2), 16),
      ];
      return isBlockedIPv4(octets.join('.'));
    }

    // Unspecified (::) and loopback (::1, including fully expanded forms).
    if (groups.every((group) => group === '0000')) {
      return true;
    }
    if (
      groups.slice(0, 7).every((group) => group === '0000') &&
      groups[7] === '0001'
    ) {
      return true;
    }

    // Unique-local fc00::/7 and link-local fe80::/10.
    const firstGroup = Number.parseInt(groups[0], 16);
    if (firstGroup >= 0xfc00 && firstGroup <= 0xfdff) {
      return true;
    }
    if (firstGroup >= 0xfe80 && firstGroup <= 0xfebf) {
      return true;
    }

    return false;
  }

  return false;
}

function isBlockedIPv4(host: string): boolean {
  const [a = 0, b = 0] = host.split('.').map((part) => Number(part));
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a === 169 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && b >= 18 && b <= 19)
  );
}

/**
 * Expand an IPv6 literal (without an embedded dotted IPv4 tail) into eight
 * zero-padded hextets so loopback/link-local/unique-local forms can be
 * compared regardless of `::` compression.
 */
function expandIPv6(host: string): string[] {
  const [head, tail] = host.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail === undefined ? null : tail ? tail.split(':') : [];

  const groups =
    tailGroups === null
      ? headGroups
      : [
          ...headGroups,
          ...Array<string>(
            Math.max(0, 8 - headGroups.length - tailGroups.length),
          ).fill('0'),
          ...tailGroups,
        ];

  return groups.map((group) => group.padStart(4, '0'));
}
