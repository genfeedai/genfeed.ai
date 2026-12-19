import { formatThreadAge } from '@ui/lists/thread-list/group-by-recency';
import { useLocale } from 'next-intl';
import { useSyncExternalStore } from 'react';
import type { AgentThreadTimeProps } from '@/components/workspace-shell/props/agent-threads-panel.props';

const MINUTE_MS = 60_000;

function subscribeToMinutes(onTick: () => void): () => void {
  const timer = setInterval(onTick, MINUTE_MS);
  return () => clearInterval(timer);
}

function readMinute(): number {
  return Math.floor(Date.now() / MINUTE_MS);
}

/**
 * A thread's age. It keeps its own clock, so a new minute renders this text
 * again and leaves the rest of the list alone.
 */
export default function AgentThreadTime({ value }: AgentThreadTimeProps) {
  const locale = useLocale();
  const minute = useSyncExternalStore(
    subscribeToMinutes,
    readMinute,
    readMinute,
  );
  return <>{formatThreadAge(value, locale, new Date(minute * MINUTE_MS))}</>;
}
