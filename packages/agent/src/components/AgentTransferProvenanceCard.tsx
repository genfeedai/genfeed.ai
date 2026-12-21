import { AgentCardCollapseToggle } from '@genfeedai/agent/components/AgentCardCollapseToggle';
import { useAgentHandoff } from '@genfeedai/agent/components/AgentHandoffContext';
import { useAgentThreadOpen } from '@genfeedai/agent/components/AgentThreadOpenContext';
import { useAgentThreadResolution } from '@genfeedai/agent/components/AgentThreadResolutionContext';
import {
  AGENT_CONVERSATION_INLINE_ROW_CLASS,
  AGENT_CONVERSATION_SURFACE_CLASS,
} from '@genfeedai/agent/constants/conversation-layout.constant';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { AgentTransferPresentation } from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCheck,
  CheckCircle2,
  Clipboard,
  ExternalLink,
  Loader2,
  RotateCcw,
  Send,
  Undo2,
  XCircle,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo, useState } from 'react';

interface AgentTransferProvenanceCardProps {
  action: AgentUiActionOf<'agent_transfer_card'>;
  apiService?: AgentApiService;
  onCopy?: (content: string) => void | Promise<void>;
  onUiAction?: AgentUiActionHandler;
}

const TERMINAL_SUCCESS = new Set(['COMPLETED', 'DELIVERED']);
const ACTIVE = new Set(['PENDING', 'QUEUED', 'RUNNING']);
const AWAITING_ACCEPTANCE = 'AWAITING_ACCEPTANCE';

function readTransfer(
  action: AgentUiActionOf<'agent_transfer_card'>,
): AgentTransferPresentation | null {
  const transfer = action.data?.transfer;
  return transfer && typeof transfer === 'object'
    ? (transfer as AgentTransferPresentation)
    : null;
}

export function AgentTransferProvenanceCard({
  action,
  apiService,
  onCopy,
  onUiAction,
}: AgentTransferProvenanceCardProps): ReactElement {
  const translate = useTranslations('agent.transferProvenance');
  const openThread = useAgentThreadOpen();
  const resolution = useAgentThreadResolution();
  const transfer = readTransfer(action);
  const direction =
    transfer?.direction ??
    (action.data?.direction === 'inbound' ? 'inbound' : 'outbound');
  const persistedStatus =
    transfer?.status ?? String(action.data?.status ?? 'PENDING');
  const [localStatus, setLocalStatus] = useState<string | null>(null);
  const status = localStatus ?? persistedStatus;
  // A hand-off crosses to a teammate's thread: the card names the teammate and
  // never links a conversation the viewer cannot open (#9940).
  const isHandoff = Boolean(
    transfer?.destinationUserId &&
      transfer.destinationUserId !== transfer.userId,
  );
  const handoff = useAgentHandoff();
  const teammateId =
    direction === 'inbound' ? transfer?.userId : transfer?.destinationUserId;
  const teammateName =
    (teammateId ? handoff?.nameOf(teammateId) : undefined) ??
    translate('teammateFallback');
  const [isAnswering, setIsAnswering] = useState(false);
  const content = transfer?.content ?? String(action.data?.content ?? '');
  const counterpartId = isHandoff
    ? undefined
    : direction === 'inbound'
      ? transfer?.sourceThreadId
      : (transfer?.destinationThreadId ??
        (typeof action.data?.destinationThreadId === 'string'
          ? action.data.destinationThreadId
          : undefined));
  const counterpartTitle =
    direction === 'inbound'
      ? transfer?.sourceThreadTitle
      : transfer?.destinationThreadTitle;
  const isResolved = counterpartId
    ? (resolution?.isResolved(counterpartId) ?? false)
    : false;
  const isResolutionPending = counterpartId
    ? (resolution?.isPending(counterpartId) ?? false)
    : false;
  const isFailed = status === 'FAILED' || status === 'DEPTH_LIMIT_REACHED';
  const isAwaitingMyAnswer =
    isHandoff && direction === 'inbound' && status === AWAITING_ACCEPTANCE;
  const [isExpanded, setIsExpanded] = useState(isFailed || isAwaitingMyAnswer);
  const [isRetrying, setIsRetrying] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const createdAt = transfer?.createdAt
    ? formatShortDate(transfer.createdAt)
    : null;

  const statusLabel = useMemo(() => {
    if (status === 'DEPTH_LIMIT_REACHED') return 'Loop limit reached';
    return status.toLowerCase().replaceAll('_', ' ');
  }, [status]);

  const StatusIcon = TERMINAL_SUCCESS.has(status)
    ? CheckCircle2
    : isFailed
      ? XCircle
      : ACTIVE.has(status)
        ? Loader2
        : Send;
  const primaryCta = action.ctas?.find(
    (cta) => cta.action === 'confirm_agent_transfer',
  );

  const copy = async () => {
    if (onCopy) {
      await onCopy(content);
      return;
    }
    await ClipboardService.getInstance().copyToClipboard(content);
  };

  const retry = async () => {
    if (!apiService || !transfer?.id || isRetrying) return;
    setIsRetrying(true);
    setLocalError(null);
    try {
      await apiService.retryAgentTransfer(transfer.id);
      setLocalStatus('QUEUED');
    } catch (error: unknown) {
      setLocalError(getJsonApiErrorMessage(error, 'Retry failed.'));
    } finally {
      setIsRetrying(false);
    }
  };

  const answer = async (decision: 'accept' | 'decline') => {
    if (!handoff || !transfer?.id || isAnswering) return;
    setIsAnswering(true);
    setLocalError(null);
    try {
      const updated =
        decision === 'accept'
          ? await handoff.accept(transfer.id)
          : await handoff.decline(transfer.id);
      setLocalStatus(
        updated.status ?? (decision === 'accept' ? 'PENDING' : 'DECLINED'),
      );
    } catch (error: unknown) {
      setLocalError(getJsonApiErrorMessage(error, translate('answerFailed')));
    } finally {
      setIsAnswering(false);
    }
  };

  const headerTitle = isHandoff
    ? translate(direction === 'inbound' ? 'handoffFrom' : 'handoffTo', {
        name: teammateName,
      })
    : `${direction === 'inbound' ? 'Received from' : 'Sent to'} ${
        counterpartTitle || 'conversation'
      }`;

  const header = (
    <div className="flex min-w-0 items-center gap-2">
      {direction === 'inbound' ? (
        <ArrowDownLeft className="size-4 shrink-0 text-primary" />
      ) : (
        <ArrowUpRight className="size-4 shrink-0 text-primary" />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-foreground/90">
          {headerTitle}
        </div>
      </div>
      <InlineMessage
        as="span"
        className="inline-flex items-center gap-1 capitalize"
        role="status"
        size="xs"
        tone={isFailed ? 'error' : 'muted'}
      >
        {/* ui-guard-allow:loading-spinner -- status glyph rotates while the transfer is active */}
        <StatusIcon
          aria-hidden="true"
          className={cn('size-3.5', ACTIVE.has(status) && 'animate-spin')}
        />
        {statusLabel}
      </InlineMessage>
      {isResolved ? (
        <Badge
          data-testid="agent-transfer-resolved"
          icon={<CheckCheck />}
          variant="success"
        >
          {translate('resolved')}
        </Badge>
      ) : null}
      {resolution && counterpartId && direction === 'outbound' ? (
        <Button
          data-testid="agent-transfer-resolution"
          isDisabled={isResolutionPending}
          onClick={() =>
            void (isResolved
              ? resolution.reopenThread(counterpartId)
              : resolution.resolveThread(counterpartId))
          }
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {isResolved ? (
            <Undo2 className="size-3.5" />
          ) : (
            <CheckCheck className="size-3.5" />
          )}
          {isResolved ? translate('reopen') : translate('resolve')}
        </Button>
      ) : null}
      {openThread && counterpartId ? (
        <Button
          data-testid="agent-transfer-open-thread"
          onClick={() => openThread(counterpartId)}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {translate('openInThreads')}
        </Button>
      ) : null}
      <AgentCardCollapseToggle
        isCollapsed={!isExpanded}
        labelCollapse="Collapse transfer details"
        labelExpand="Expand transfer details"
        onToggle={() => setIsExpanded((value) => !value)}
      />
    </div>
  );

  if (!isExpanded) {
    return (
      <div
        className={AGENT_CONVERSATION_INLINE_ROW_CLASS}
        data-testid="agent-transfer-card"
      >
        {header}
      </div>
    );
  }

  return (
    <section
      aria-label="Conversation transfer"
      className={cn(AGENT_CONVERSATION_SURFACE_CLASS, 'my-2 space-y-3 p-3')}
      data-testid="agent-transfer-card"
    >
      {header}
      <p className="whitespace-pre-wrap text-sm leading-6 text-foreground/90">
        {content}
      </p>
      {isHandoff &&
      direction === 'outbound' &&
      status === AWAITING_ACCEPTANCE ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="agent-handoff-waiting"
        >
          {translate('waitingFor', { name: teammateName })}
        </p>
      ) : null}
      {isHandoff && direction === 'inbound' ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="agent-handoff-note"
        >
          {isAwaitingMyAnswer
            ? translate('runsWithYourPermissions')
            : status === 'DECLINED'
              ? translate('declinedByYou', { name: teammateName })
              : translate('accepted')}
        </p>
      ) : null}
      {transfer?.completionSummary ? (
        <p className="border-l-2 border-success/40 pl-3 text-sm text-muted-foreground">
          {transfer.completionSummary}
        </p>
      ) : null}
      {transfer?.failureReason || localError ? (
        <InlineMessage tone="error">
          {localError ?? transfer?.failureReason}
        </InlineMessage>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          aria-label="Copy transferred context"
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
          onClick={() => void copy()}
        >
          <Clipboard className="size-3.5" />
          {translate('copy')}
        </Button>
        {counterpartId ? (
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <a
              href={`${APP_ROUTES.AGENT.ROOT}/${encodeURIComponent(counterpartId)}`}
            >
              <ExternalLink className="size-3.5" />
              {translate('openConversation')}
            </a>
          </Button>
        ) : null}
        {primaryCta?.action ? (
          <Button
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
            onClick={() =>
              void onUiAction?.(primaryCta.action ?? '', primaryCta.payload)
            }
          >
            <Send className="size-3.5" />
            {primaryCta.label}
          </Button>
        ) : null}
        {isAwaitingMyAnswer ? (
          <>
            <Button
              data-testid="agent-handoff-accept"
              isDisabled={!handoff || isAnswering}
              onClick={() => void answer('accept')}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
            >
              {translate('accept')}
            </Button>
            <Button
              data-testid="agent-handoff-decline"
              isDisabled={!handoff || isAnswering}
              onClick={() => void answer('decline')}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              {translate('decline')}
            </Button>
          </>
        ) : null}
        {status === 'FAILED' &&
        transfer?.deliveryMode === 'SEND_AND_RUN' &&
        !(isHandoff && direction === 'outbound') ? (
          <Button
            isDisabled={!apiService || isRetrying}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
            onClick={() => void retry()}
          >
            {/* ui-guard-allow:loading-spinner -- retry icon rotates while retrying */}
            <RotateCcw
              className={cn('size-3.5', isRetrying && 'animate-spin')}
            />
            {isRetrying ? 'Retrying…' : 'Retry'}
          </Button>
        ) : null}
        {createdAt ? (
          <time className="ml-auto text-xs text-muted-foreground">
            {createdAt}
          </time>
        ) : null}
      </div>
    </section>
  );
}
