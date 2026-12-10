import { AgentChatMessageFooter } from '@genfeedai/agent/components/AgentChatMessageFooter';
import { AgentGeneratedTextCard } from '@genfeedai/agent/components/AgentGeneratedTextCard';
import { LazySafeMarkdown } from '@genfeedai/agent/components/LazySafeMarkdown';
import { UiActionRenderer } from '@genfeedai/agent/components/UiActionRenderer';
import { USER_MESSAGE_COLLAPSE_MAX_HEIGHT_CLASS } from '@genfeedai/agent/constants/agent-message-collapse.constant';
import {
  AGENT_ASSISTANT_PROSE_CLASS,
  AGENT_CONVERSATION_USER_BUBBLE_CLASS,
} from '@genfeedai/agent/constants/conversation-layout.constant';
import type {
  AgentChatMessage as AgentChatMessageType,
  AgentUiActionHandler,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { buildLocalRunCard } from '@genfeedai/agent/utils/local-run-card.util';
import { shouldCollapseUserMessage } from '@genfeedai/agent/utils/should-collapse-user-message';
import {
  hasProductResultCard,
  shouldRenderCompletionSummary,
} from '@genfeedai/agent/utils/should-render-completion-summary';
import { stripTrailingReplyEnvelope } from '@genfeedai/agent/utils/strip-reply-envelope.util';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import { collapseOAuthConnectCards } from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import KnowledgeCitationList from '@ui/knowledge/KnowledgeCitationList';
import { Alert } from '@ui/primitives/alert';
import { Avatar } from '@ui/primitives/avatar';
import { Button } from '@ui/primitives/button';
import { SCROLL_FOCUS_SURFACE_CLASS } from '@ui/styles/scroll-focus';
import DateText from '@ui/time/DateText';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import {
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from 'react';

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
  /**
   * Who wrote this user turn. Set only in a thread with more than one author,
   * where it shows above the bubble; a thread with one author names no one.
   */
  author?: { avatarUrl?: string | null; name: string };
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
  const userAttachments = message.metadata?.attachments;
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
  const [isExpanded, setIsExpanded] = useState(false);
  const shouldTruncateContent =
    isUser && shouldCollapseUserMessage(message.content ?? '');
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
  // Stabilize the entrance-animation delay object so `React.memo` sees a
  // reference-equal `style` prop across re-renders where `messageIndex`
  // hasn't changed — an inline `{ animationDelay: ... }` literal would defeat
  // memoization on every render regardless of prop equality elsewhere.
  const entranceAnimationStyle = useMemo(
    () => ({ animationDelay: `${Math.min(messageIndex * 25, 150)}ms` }),
    [messageIndex],
  );

  return (
    <div
      id={messageAnchorId}
      className={cn(
        // One group per message: the time and actions under it reveal on
        // hover of this message only, attached to it like Claude desktop.
        'group flex min-w-0 w-full scroll-mt-4 flex-col motion-reduce:animate-none animate-in fade-in slide-in-from-bottom-1 duration-200 ease-out',
        isUser ? 'mb-3 items-end' : 'mb-2 items-start',
      )}
      style={entranceAnimationStyle}
    >
      {isUser && author ? (
        <div
          className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"
          data-testid="agent-message-author"
        >
          <Avatar name={author.name} size="2xs" src={author.avatarUrl} />
          <span className="font-medium text-foreground/80">{author.name}</span>
          <DateText value={message.createdAt} />
        </div>
      ) : null}
      <div
        data-message-role={message.role}
        data-message-surface={isUser ? 'prompt' : 'inline'}
        className={cn(
          'relative min-w-0 transition-[border-color,background-color,box-shadow] duration-300',
          isHighlighted && !isUser && SCROLL_FOCUS_SURFACE_CLASS,
          isUser
            ? AGENT_CONVERSATION_USER_BUBBLE_CLASS
            : // Free-text assistant: no card chrome — document flow like T3/chat
              'w-full max-w-full border-0 bg-transparent py-1 text-sm leading-7 text-foreground shadow-none',
        )}
      >
        <UserPromptCard isUser={isUser}>
          <h3 className="sr-only">
            {isUser ? 'Your message' : 'Assistant message'}
          </h3>

          {shouldRenderMessageContent && (
            <div
              className={cn(
                'relative overflow-hidden',
                !isExpanded &&
                  shouldTruncateContent &&
                  USER_MESSAGE_COLLAPSE_MAX_HEIGHT_CLASS,
              )}
            >
              <LazySafeMarkdown
                content={displayContent}
                enhanceStructure={!isUser}
                className={cn(
                  // min-w-0 + anywhere: long tokens / inline code must wrap inside
                  // the track instead of expanding the conversation column.
                  'min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-inherit',
                  isUser
                    ? 'text-sm leading-6 text-foreground [&_p]:my-1'
                    : AGENT_ASSISTANT_PROSE_CLASS,
                )}
              />
              {!isUser && message.metadata?.knowledgeCitations ? (
                <KnowledgeCitationList
                  citations={message.metadata.knowledgeCitations}
                />
              ) : null}
              {!isExpanded && shouldTruncateContent && (
                // Fades into the bubble's own plane, not a different shade.
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-tertiary to-transparent" />
              )}
            </div>
          )}
          {shouldSuppressFallbackMessage && !completionSummaryAction ? (
            <Alert size="sm" variant="note">
              Results are ready below.
            </Alert>
          ) : null}
          {shouldRenderMessageContent && shouldTruncateContent && (
            <Button
              variant={ButtonVariant.LINK}
              size={ButtonSize.XS}
              withWrapper={false}
              onClick={() => setIsExpanded((prev) => !prev)}
            >
              {isExpanded ? 'Show less' : 'Show more'}
            </Button>
          )}

          {isUser && userAttachments && userAttachments.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {userAttachments.map((attachment) => (
                <div
                  key={attachment.ingredientId}
                  className="size-10 shrink-0 overflow-hidden rounded-lg border border-border/60"
                >
                  <Image
                    width={40}
                    height={40}
                    unoptimized
                    src={attachment.url}
                    alt={attachment.name ?? 'Attached image'}
                    className="h-full w-full object-cover"
                  />
                </div>
              ))}
            </div>
          )}

          {shouldRenderGeneratedTextCard && (
            <AgentGeneratedTextCard
              title={generatedContentTitle}
              content={generatedContent ?? ''}
              onCopy={onCopy}
              onInsert={
                !isReadOnly && onUiAction
                  ? handleInsertGeneratedContent
                  : undefined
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
              onRetry={
                !isReadOnly && onRetry ? () => onRetry(message) : undefined
              }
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
        </UserPromptCard>
      </div>

      {/* A reply that is only a card (a plan, a result) lets the card own its
          chrome; a text reply gets the time and actions row. */}
      {showFooter &&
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
      ) : null}
    </div>
  );
}

function UserPromptCard({
  children,
  isUser,
}: {
  children: ReactNode;
  isUser: boolean;
}): ReactElement {
  if (!isUser) {
    return <>{children}</>;
  }

  return (
    // Inset is the recessed step above the card plane: on the dark canvas a
    // bg-card prompt disappears into the page.
    <Card
      variant={CardVariant.INSET}
      padding={CardPadding.SM}
      gap={CardGap.NONE}
      data-testid="agent-user-prompt"
    >
      <div className="text-sm leading-6 text-foreground">{children}</div>
    </Card>
  );
}

export const AgentChatMessage = memo(AgentChatMessageInner);
