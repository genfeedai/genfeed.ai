import { isIPv6 } from 'node:net';

const IPV4_MAPPED_PREFIX = '::ffff:';
const IPV6_GROUP_COUNT = 8;
/** The /64 one subscriber controls, and can take any address in. */
const IPV6_NETWORK_GROUP_COUNT = 4;

/**
 * The network a per-visitor limit counts by: an IPv4 address as it is, and an
 * IPv6 address by its /64, since one connection can use every address in it.
 * An unknown address maps to an empty string, so all of them share one limit.
 */
export function resolveClientNetwork(ipAddress: string | undefined): string {
  const address = (ipAddress ?? '').trim().toLowerCase().split('%')[0] ?? '';
  if (address.startsWith(IPV4_MAPPED_PREFIX) && address.includes('.')) {
    return address.slice(IPV4_MAPPED_PREFIX.length);
  }
  if (!isIPv6(address)) {
    return address;
  }

  const [head = '', tail] = address.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const missingCount =
    tail === undefined
      ? 0
      : IPV6_GROUP_COUNT - headGroups.length - tailGroups.length;
  const groups = [
    ...headGroups,
    ...Array.from({ length: Math.max(0, missingCount) }, () => '0'),
    ...tailGroups,
  ];
  const network = groups
    .slice(0, IPV6_NETWORK_GROUP_COUNT)
    .map((group) => Number.parseInt(group, 16).toString(16));
  return `${network.join(':')}::/64`;
}
