import type { AgentSocketConnectionState } from '@genfeedai/agent/stores/agent-chat.store';
import { formatAgentError } from '@genfeedai/agent/utils/format-agent-error.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { CopyButton } from '@ui/buttons/CopyButton';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { type Notice, NoticeQueue } from '@ui/primitives/notice-queue';
import { SignalZero, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { buildAgentRunFailureCopyText } from './AgentRunFailureCard';

/**
 * The order notices are shown in. A notice that blocks sending and offers the
 * way out comes first, then what went wrong, then what only informs.
 */
const NOTICE_ORDER = [
  'runtime-blocked',
  'error',
  'archived',
  'stalled',
  'connection',
  'thread-update',
  'runtime',
] as const;

export interface AgentComposerNotice extends Notice {
  id: (typeof NOTICE_ORDER)[number];
}

interface AgentComposerNoticesProps {
  error: string | null;
  /** The active turn went quiet; offer to keep waiting or stop and retry. */
  isTurnStalled?: boolean;
  notices?: readonly AgentComposerNotice[];
  onClearError: () => void;
  onKeepWaiting?: () => void;
  onStopAndRetry?: () => void | Promise<void>;
  socketConnectionState?: AgentSocketConnectionState;
}

function splitComposerError(error: string): {
  detail: string | null;
  recovery: string | null;
  summary: string;
  title: string;
} {
  const formatted = formatAgentError(error);
  return {
    detail: formatted.detail,
    recovery: formatted.recovery,
    summary: formatted.summary,
    title: formatted.title,
  };
}

/**
 * The only owner of notices in a conversation. Every notice above the prompt
 * goes through here, so two of them never stack.
 */
export function AgentComposerNotices({
  error,
  isTurnStalled = false,
  notices = [],
  onClearError,
  onKeepWaiting,
  onStopAndRetry,
  socketConnectionState = 'connected',
}: AgentComposerNoticesProps): ReactElement {
  const translateStalled = useTranslations('agent.stalledTurn');
  const translateError = useTranslations('agent.composerError');
  const composerError = error ? splitComposerError(error) : null;
  const isApprovalExpired = composerError?.title === 'Approval expired';
  const due: AgentComposerNotice[] = [...notices];

  if (composerError) {
    due.push({
      id: 'error',
      content: (
        <Alert
          closeLabel="Dismiss composer error"
          icon={<TriangleAlert aria-hidden className="size-4" />}
          onClose={onClearError}
          placement="drawer"
          size="sm"
          variant={isApprovalExpired ? 'warning' : 'destructive'}
        >
          <AlertTitle>{composerError.title}</AlertTitle>
          <AlertDescription>{composerError.summary}</AlertDescription>
          {composerError.detail ? (
            <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words font-mono text-2xs leading-5 text-muted-foreground">
              {composerError.detail}
            </p>
          ) : null}
          {composerError.recovery ? (
            <p className="mt-1 text-2xs leading-5 text-muted-foreground">
              {composerError.recovery}
            </p>
          ) : null}
          <AlertActions>
            <CopyButton
              ariaLabel={translateError('copyError')}
              copiedLabel={translateError('errorCopied')}
              key={composerError.summary}
              label={translateError('copyErrorForAgent')}
              value={() => buildAgentRunFailureCopyText(error)}
              withWrapper={false}
            />
          </AlertActions>
        </Alert>
      ),
    });
  }
  if (isTurnStalled) {
    due.push({
      id: 'stalled',
      content: (
        <Alert
          icon={<TriangleAlert aria-hidden className="size-4" />}
          placement="drawer"
          size="sm"
          variant="warning"
        >
          <AlertTitle>{translateStalled('title')}</AlertTitle>
          <AlertDescription>{translateStalled('description')}</AlertDescription>
          <AlertActions>
            <Button
              label={translateStalled('keepWaiting')}
              onClick={onKeepWaiting}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            />
            <Button
              label={translateStalled('stopAndRetry')}
              onClick={() => {
                void onStopAndRetry?.();
              }}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
            />
          </AlertActions>
        </Alert>
      ),
    });
  }
  if (socketConnectionState !== 'connected') {
    due.push({
      id: 'connection',
      content: (
        <Alert
          icon={<SignalZero aria-hidden className="size-4" />}
          placement="drawer"
          role="status"
          size="sm"
          variant="warning"
        >
          {socketConnectionState === 'offline'
            ? 'Offline. Your draft is safe; sending is paused.'
            : socketConnectionState === 'connecting'
              ? 'Connecting. Your draft is safe; sending starts when connected.'
              : 'Reconnecting. Your draft is safe; sending resumes when connected.'}
        </Alert>
      ),
    });
  }

  return (
    <NoticeQueue
      notices={due.sort(
        (a, b) => NOTICE_ORDER.indexOf(a.id) - NOTICE_ORDER.indexOf(b.id),
      )}
    />
  );
}
