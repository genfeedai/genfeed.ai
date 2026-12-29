import type {
  AccountRowStatus,
  AccountRowStatusInput,
} from '@props/pages/brand-integrations.props';
import {
  getAccountConnectionStatus,
  needsDirectMessageReconnect,
} from './account-connection-status.util';
import {
  isConnectedWithoutScheduling,
  READINESS_CHECKS,
} from './publishing-readiness.util';

/**
 * The one thing to know about an account, in a few words. A lost connection
 * wins over everything else. A login that only reads ads says so, since it never
 * publishes, and a working account on a platform without scheduling is
 * "Connected". Then comes a failed check that blocks publishing, then an
 * X account without DM access, which is known before any check has run. After
 * those, an account that can publish is "Ready" and any other names the first
 * check that is not passing, failed checks first.
 */
export function getAccountRowStatus({
  connection,
  hasReadinessFailed,
  readiness,
}: AccountRowStatusInput): AccountRowStatus {
  const connectionStatus = getAccountConnectionStatus(connection);
  if (connectionStatus === 'needsReconnect') {
    return { label: 'readiness.status.reconnect', tone: 'attention' };
  }
  if (connectionStatus === 'adsOnly') {
    return { label: 'adsOnly', tone: 'neutral' };
  }
  const isBlocked = readiness?.state === 'blocked';
  if (!isBlocked && needsDirectMessageReconnect(connection)) {
    return { label: 'dmReconnectBadge', tone: 'attention' };
  }
  if (!readiness) {
    return {
      label: hasReadinessFailed
        ? 'readiness.status.unavailable'
        : 'readiness.status.checking',
      tone: 'neutral',
    };
  }
  if (readiness.state === 'publish_capable') {
    return { label: 'readiness.status.ready', tone: 'ready' };
  }

  if (isConnectedWithoutScheduling(readiness)) {
    return { label: 'connected', tone: 'ready' };
  }

  const openCheck = (['fail', 'warn', 'unknown'] as const)
    .map((status) =>
      READINESS_CHECKS.find(([key]) => readiness[key] === status),
    )
    .find((check) => check !== undefined);

  return {
    label: openCheck
      ? `readiness.status.${openCheck[1]}`
      : isBlocked
        ? 'readiness.status.blocked'
        : 'readiness.status.setup',
    tone: isBlocked ? 'attention' : 'neutral',
  };
}
