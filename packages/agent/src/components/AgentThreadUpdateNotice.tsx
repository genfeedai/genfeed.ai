import type { AgentThreadUpdateFailure } from '@genfeedai/agent/hooks/use-agent-thread-update';
import { Alert, type AlertProps } from '@ui/primitives/alert';
import { useTranslations } from 'next-intl';

interface AgentThreadUpdateNoticeProps {
  failure: AgentThreadUpdateFailure | null;
  placement?: AlertProps['placement'];
}

export function AgentThreadUpdateNotice({
  failure,
  placement,
}: AgentThreadUpdateNoticeProps) {
  const translate = useTranslations('agent.threadRecovery');
  if (!failure) return null;

  return (
    <Alert placement={placement} size="sm" variant="destructive">
      {translate(failure === 'missing-thread' ? 'unavailable' : 'failed')}
    </Alert>
  );
}
