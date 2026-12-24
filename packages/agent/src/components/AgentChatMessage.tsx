import { AgentChatMessageFooter } from '@genfeedai/agent/components/AgentChatMessageFooter';
import {
  AgentChatMessageView,
  type AgentChatMessageViewProps,
} from '@genfeedai/agent/components/AgentChatMessageView';
import { AgentGeneratedTextCard } from '@genfeedai/agent/components/AgentGeneratedTextCard';
import { UiActionRenderer } from '@genfeedai/agent/components/UiActionRenderer';
import type {
  AgentChatMessage as AgentChatMessageType,
  AgentUiActionHandler,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { buildLocalRunCard } from '@genfeedai/agent/utils/local-run-card.util';
import {
  hasProductResultCard,
  shouldRenderCompletionSummary,
} from '@genfeedai/agent/utils/should-render-completion-summary';
import { stripTrailingReplyEnvelope } from '@genfeedai/agent/utils/strip-reply-envelope.util';
import { collapseOAuthConnectCards } from '@genfeedai/contracts/interfaces';
import KnowledgeCitationList from '@ui/knowledge/KnowledgeCitationList';
import { Alert } from '@ui/primitives/alert';
import { useTranslations } from 'next-intl';
import { memo, type ReactElement, useCallback, useMemo } from 'react';

// Re-export for consumers that import UiActionRenderer from this module
export { UiActionRenderer } from '@genfeedai/agent/components/UiActionRenderer';

interface AgentChatMessageProps {
  message: AgentChatMessageType;
  messageIndex?: number;
  apiService?: AgentApiService;
  onCopy?: (content: string) => void | Promise<void>;
  onRetry?: (message: AgentChatMessageType) => void | Promise<void>;
  onRegenerate?: (message: AgentChatMessageType) => void | Promise<void>;
  onOAuthConnect?: (platform: string) => void;
  onBrandCreate?: (payload: {
    name: string;
    description: string;
  }) => void | Promise<void>;
  /** #4670 Open in Studio: navigates to the ready-to-use Studio generate URL. */
  onOpenInStudio?: (studioUrl: string) => void;
  onSelectIngredient?: (ingredient: { id: string; title?: string }) => void;
  onUiAction?: AgentUiActionHandler;
  isBusy?: boolean;
  /** Current response is still arriving; offer next steps once it settles. */
  deferNextSteps?: boolean;
  /** Archived thread — strip mutating card actions and retry/regenerate. */
  isReadOnly?: boolean;
  /** Structured interview messages have no timeline metadata or actions. */
  showFooter?: boolean;
  messageAnchorId?: string;
  isHighlighted?: boolean;
  /** Only the user turn that owns the terminal failed run may be retried. */
  isRetryableUserPrompt?: boolean;
  onRemember?: (message: AgentChatMessageType) => void;
  author?: AgentChatMessageViewProps['author'];
}

function AgentChatMessageInner({
  message,
  messageIndex = 0,
  apiService,
  onCopy,
  onRetry,
  onRegenerate,
  onOAuthConnect,
  onBrandCreate,
  onOpenInStudio,
  onSelectIngredient,
  onUiAction,
  isBusy = false,
  deferNextSteps = false,
  isReadOnly = false,
  showFooter = true,
  messageAnchorId,
  isHighlighted = false,
  isRetryableUserPrompt = false,
  onRemember,
  author,
}: AgentChatMessageProps): ReactElement {
  const isUser = message.role === 'user';
  const generatedContent = message.metadata?.generatedContent;
  const generatedContentType = message.metadata?.contentType;
  const toolCalls = message.metadata?.toolCalls;
  const metadataTransfer = message.metadata?.agentTransfer?.transfer;
  const translateLocalRun = useTranslations('agent.localRunCard');
  // Work a workspace turn did on this computer. Desktop only: the web has no
  // such turns and shows no card for a thread that has them.
  const localRunCard = useMemo(
    () =>
      isUser || getGenfeedDesktopBridge() === null
        ? null
        : buildLocalRunCard({
            messageId: message.id,
            text: message.content ?? '',
            title: translateLocalRun('title'),
            toolCalls,
          }),
    [isUser, message.content, message.id, toolCalls, translateLocalRun],
  );
  const uiActions = useMemo(() => {
    const actions = [
      ...(message.metadata?.uiActions ?? []),
      ...(localRunCard ? [localRunCard] : []),
    ];
    if (!metadataTransfer) {
      return actions;
    }
    return [
      ...actions,
      {
        data: { transfer: metadataTransfer },
        id: `agent-transfer:${metadataTransfer.id}:${metadataTransfer.direction}`,
        title: 'Conversation transfer',
        type: 'agent_transfer_card' as const,
      },
    ];
  }, [localRunCard, message.metadata?.uiActions, metadataTransfer]);
  const normalizedUiActions = useMemo(() => {
    if (!uiActions?.length) {
      return [];
    }

    // generation_action_card (#4672 Manual-mode review) stays in the
    // transcript once resolved, same as mutation_approval_card.
    const filtered = collapseOAuthConnectCards(uiActions);

    // Drop noise Done cards when a sibling result card already owns the turn
    // (T3/Codex density — one surface per outcome, not stacked chrome).
    return filtered.filter((action) => {
      if (action.type !== 'completion_summary_card') {
        return true;
      }
      return shouldRenderCompletionSummary(action, filtered);
    });
  }, [uiActions]);
  const completionSummaryAction =
    normalizedUiActions.find(
      (action) => action.type === 'completion_summary_card',
    ) ?? null;
  const supplementalUiActions = normalizedUiActions.filter(
    (action) =>
      action.type !== 'completion_summary_card' &&
      !(deferNextSteps && action.type === 'next_steps_card'),
  );
  const turnHasProductResultCard = useMemo(
    () => hasProductResultCard(normalizedUiActions),
    [normalizedUiActions],
  );
  const isFallbackContent = message.metadata?.isFallbackContent === true;
  const isToolOnlyFallbackMessage =
    isFallbackContent &&
    ((toolCalls?.length ?? 0) > 0 || normalizedUiActions.length > 0) &&
    !generatedContent;
  const hasUiActions = normalizedUiActions.length > 0;
  const shouldSuppressFallbackMessage =
    !isUser && hasUiActions && isToolOnlyFallbackMessage;
  const displayContent = useMemo(
    () =>
      isUser
        ? message.content
        : stripTrailingReplyEnvelope(message.content ?? ''),
    [isUser, message.content],
  );
  const shouldRenderMessageContent =
    Boolean(displayContent) &&
    !shouldSuppressFallbackMessage &&
    !metadataTransfer;
  const copyContent =
    message.content.trim().length > 0
      ? message.content
      : (generatedContent ?? '').trim();
  const generatedContentTitle = useMemo<string>(() => {
    const normalizedType = generatedContentType?.trim().toLowerCase();
    if (!normalizedType) {
      return 'Generated Content';
    }
    if (normalizedType === 'post') {
      return 'Generated Post';
    }
    if (normalizedType === 'article') {
      return 'Generated Article';
    }
    if (normalizedType === 'text') {
      return 'Generated Text';
    }
    return `Generated ${normalizedType.charAt(0).toUpperCase()}${normalizedType.slice(1)}`;
  }, [generatedContentType]);
  const shouldRenderGeneratedTextCard = useMemo(() => {
    if (!generatedContent || turnHasProductResultCard) {
      return false;
    }
    const normalizedType = generatedContentType?.trim().toLowerCase();
    if (!normalizedType) {
      return true;
    }
    return ![
      'audio',
      'image',
      'images',
      'media',
      'music',
      'video',
      'videos',
    ].includes(normalizedType);
  }, [generatedContent, generatedContentType, turnHasProductResultCard]);
  // Product result cards own CTAs for the turn — suppress copy/retry footers
  // that stack next to generation/review surfaces (T3 density).
  const shouldShowAssistantActions =
    !isUser &&
    (onCopy || onRetry || onRemember) &&
    !isToolOnlyFallbackMessage &&
    !completionSummaryAction &&
    !turnHasProductResultCard &&
    !shouldRenderGeneratedTextCard;
  const handleInsertGeneratedContent = useCallback(
    (content: string) => {
      void onUiAction?.('apply_to_draft', {
        sourceAction: 'generated_content',
        text: content,
      });
    },
    [onUiAction],
  );
  // A reply that is only a card (a plan, a result) lets the card own its
  // chrome; a text reply gets the time and actions row.
  const footer =
    showFooter &&
    (isUser || shouldRenderMessageContent || shouldShowAssistantActions) ? (
      <AgentChatMessageFooter
        isUser={isUser}
        createdAt={message.createdAt}
        shouldShowAssistantActions={Boolean(shouldShowAssistantActions)}
        isBusy={isBusy || isReadOnly}
        copyContent={copyContent}
        message={message}
        onCopy={onCopy}
        onRetry={
          isUser && !isReadOnly && isRetryableUserPrompt ? onRetry : undefined
        }
        onRemember={isUser || isReadOnly ? undefined : onRemember}
      />
    ) : null;

  return (
    <AgentChatMessageView
      author={author}
      citations={
        !isUser && message.metadata?.knowledgeCitations ? (
          <KnowledgeCitationList
            citations={message.metadata.knowledgeCitations}
          />
        ) : null
      }
      content={shouldRenderMessageContent ? displayContent : null}
      footer={footer}
      isHighlighted={isHighlighted}
      message={message}
      messageAnchorId={messageAnchorId}
      messageIndex={messageIndex}
    >
      {shouldSuppressFallbackMessage && !completionSummaryAction ? (
        <Alert size="sm" variant="note">
          Results are ready below.
        </Alert>
      ) : null}

      {shouldRenderGeneratedTextCard && (
        <AgentGeneratedTextCard
          title={generatedContentTitle}
          content={generatedContent ?? ''}
          onCopy={onCopy}
          onInsert={
            !isReadOnly && onUiAction ? handleInsertGeneratedContent : undefined
          }
          onRegenerate={
            !isReadOnly && onRegenerate
              ? () => onRegenerate(message)
              : undefined
          }
          isBusy={isBusy}
        />
      )}

      {/* UI action cards from tool results */}
      {completionSummaryAction ? (
        <UiActionRenderer
          key={`ui-action-${completionSummaryAction.id}`}
          action={completionSummaryAction}
          apiService={apiService}
          isDisabled={isBusy}
          isReadOnly={isReadOnly}
          onCopy={onCopy}
          onOAuthConnect={onOAuthConnect}
          onBrandCreate={onBrandCreate}
          onOpenInStudio={onOpenInStudio}
          onRetry={!isReadOnly && onRetry ? () => onRetry(message) : undefined}
          onSelectIngredient={onSelectIngredient}
          onUiAction={onUiAction}
        />
      ) : null}

      {supplementalUiActions.length > 0 &&
        supplementalUiActions.map((action) => (
          <UiActionRenderer
            key={`ui-action-${action.id}`}
            action={action}
            apiService={apiService}
            isDisabled={isBusy}
            isReadOnly={isReadOnly}
            onCopy={onCopy}
            onOAuthConnect={onOAuthConnect}
            onBrandCreate={onBrandCreate}
            onOpenInStudio={onOpenInStudio}
            onRetry={
              !isReadOnly && onRetry ? () => onRetry(message) : undefined
            }
            onSelectIngredient={onSelectIngredient}
            onUiAction={onUiAction}
          />
        ))}
    </AgentChatMessageView>
  );
}

export const AgentChatMessage = memo(AgentChatMessageInner);
