import { formatAgentError } from '@genfeedai/agent/utils/format-agent-error.util';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { useTranslations } from 'next-intl';

interface AgentThreadForkNoticeProps {
  /** Why the fork failed, as `serializeAgentError` wrote it; null for none. */
  error: string | null;
  onClose: () => void;
}

/** A fork that failed says so by itself: the thread it came from is fine. */
export function AgentThreadForkNotice({
  error,
  onClose,
}: AgentThreadForkNoticeProps) {
  const translate = useTranslations('agent.conversationError');
  if (!error) return null;

  const { recovery, summary, title } = formatAgentError(error);
  return (
    <Alert
      closeLabel={translate('dismissAriaLabel')}
      onClose={onClose}
      size="sm"
      variant="destructive"
    >
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {[summary, recovery].filter(Boolean).join(' ')}
      </AlertDescription>
    </Alert>
  );
}
