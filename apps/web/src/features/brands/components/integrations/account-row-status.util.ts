import type {
  AccountRowStatus,
  AccountRowStatusInput,
} from '@props/pages/brand-integrations.props';
import {
  getAccountConnectionStatus,
  needsDirectMessageReconnect,
} from './account-connection-status.util';
import { READINESS_CHECKS } from './publishing-readiness.util';

/**
 * The one thing to know about an account, in a few words. A lost connection
 * wins over everything else; an account that can publish is "Ready"; any other
 * names the first check that is not passing, failed checks first.
 */
export function getAccountRowStatus({
  connection,
  hasReadinessFailed,
  readiness,
}: AccountRowStatusInput): AccountRowStatus {
  if (getAccountConnectionStatus(connection) === 'needsReconnect') {
    return { label: 'readiness.status.reconnect', tone: 'attention' };
  }
  if (!readiness) {
    return {
      label: hasReadinessFailed
        ? 'readiness.status.unavailable'
        : 'readiness.status.checking',
      tone: 'neutral',
    };
  }
  const isBlocked = readiness.state === 'blocked';
  if (readiness.state === 'publish_capable') {
    return needsDirectMessageReconnect(connection)
      ? { label: 'dmReconnectBadge', tone: 'attention' }
      : { label: 'readiness.status.ready', tone: 'ready' };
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
