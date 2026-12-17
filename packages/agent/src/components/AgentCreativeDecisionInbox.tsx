'use client';

import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  IDesktopCreativeDecisionAnswerRequest,
  IDesktopCreativeDecisionItem,
} from '@genfeedai/contracts/desktop';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { Text } from '@ui/typography/text';
import { Check, X } from 'lucide-react';
import NextImage from 'next/image';
import { useTranslations } from 'next-intl';
import {
  type KeyboardEvent,
  type ReactElement,
  useState,
  useSyncExternalStore,
} from 'react';

const DIGIT_KEY_PATTERN = /^[1-9]$/;
const EMPTY_DECISIONS: IDesktopCreativeDecisionItem[] = [];

let cachedStudioDecisions: IDesktopCreativeDecisionItem[] = EMPTY_DECISIONS;
const studioDecisionListeners = new Set<() => void>();
let activeBridgeUnsubscribe: (() => void) | null = null;

function notifyStudioDecisionListeners(): void {
  for (const listener of studioDecisionListeners) {
    listener();
  }
}

function refreshStudioDecisions(): void {
  const studio = getGenfeedDesktopBridge()?.studio;
  if (!studio) {
    return;
  }
  void studio
    .listDecisions('pending')
    .then((items) => {
      cachedStudioDecisions = items;
      notifyStudioDecisionListeners();
    })
    .catch(() => undefined);
}

function subscribeStudioDecisions(listener: () => void): () => void {
  studioDecisionListeners.add(listener);
  if (studioDecisionListeners.size === 1) {
    const studio = getGenfeedDesktopBridge()?.studio;
    if (studio) {
      refreshStudioDecisions();
      activeBridgeUnsubscribe = studio.onDidChange(refreshStudioDecisions);
    }
  }

  return () => {
    studioDecisionListeners.delete(listener);
    if (studioDecisionListeners.size === 0 && activeBridgeUnsubscribe) {
      activeBridgeUnsubscribe();
      activeBridgeUnsubscribe = null;
    }
  };
}

function getStudioDecisionsSnapshot(): IDesktopCreativeDecisionItem[] {
  return cachedStudioDecisions;
}

function getStudioDecisionsServerSnapshot(): IDesktopCreativeDecisionItem[] {
  return EMPTY_DECISIONS;
}

interface AgentCreativeDecisionInboxProps {
  className?: string;
  /** Controlled pending decisions (e.g. tests or remote companion). */
  decisions?: IDesktopCreativeDecisionItem[];
  onAnswer?: (request: IDesktopCreativeDecisionAnswerRequest) => Promise<void>;
  onWithdraw?: (decisionId: string) => Promise<void>;
}

function getDecisionKindKey(
  kind: IDesktopCreativeDecisionItem['kind'],
):
  | 'kindApproval'
  | 'kindPublishConfirm'
  | 'kindStoryboardApproval'
  | 'kindVariationPick' {
  if (kind === 'variation_pick') {
    return 'kindVariationPick';
  }
  if (kind === 'storyboard_approval') {
    return 'kindStoryboardApproval';
  }
  if (kind === 'publish_confirm') {
    return 'kindPublishConfirm';
  }
  return 'kindApproval';
}

/**
 * Keyboard-first Creative Decision Inbox for Genfeed Desktop. Surfaces pending
 * 3-up variation picks, storyboard credit gates, and publish confirmations from
 * the local control plane (`1-9` picks an option, `Enter` confirms, `j`/`k`
 * steps through the queue).
 */
export function AgentCreativeDecisionInbox({
  className,
  decisions: controlledDecisions,
  onAnswer,
  onWithdraw,
}: AgentCreativeDecisionInboxProps): ReactElement | null {
  const translate = useTranslations('agent.decisionInbox');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const bridgeDecisions = useSyncExternalStore(
    subscribeStudioDecisions,
    getStudioDecisionsSnapshot,
    getStudioDecisionsServerSnapshot,
  );

  const items = controlledDecisions ?? bridgeDecisions;
  const clampedIndex = Math.max(
    0,
    items.findIndex((item) => item.decisionId === activeId),
  );
  const current = items[clampedIndex];
  const currentId = current?.decisionId ?? null;
  if (activeId !== currentId) {
    setActiveId(currentId);
    setSelectedOptionId(null);
    setReason('');
    setErrorMessage(null);
  }
  if (!current) {
    return null;
  }

  const resolvedOption =
    current.options.find((option) => option.id === selectedOptionId) ??
    current.options[0] ??
    null;

  const submitAnswer = async (optionIdOverride?: string): Promise<void> => {
    const option =
      current.options.find((item) => item.id === optionIdOverride) ??
      resolvedOption;
    if (!option || isSubmitting) {
      return;
    }
    if (option.requireReason && !reason.trim()) {
      setErrorMessage(translate('reasonRequired'));
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const request: IDesktopCreativeDecisionAnswerRequest = {
        decisionId: current.decisionId,
        optionId: option.id,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      };
      if (onAnswer) {
        await onAnswer(request);
      } else {
        await getGenfeedDesktopBridge()?.studio?.answerDecision(request);
      }
      setReason('');
      setSelectedOptionId(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleWithdraw = async (): Promise<void> => {
    if (isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    try {
      if (onWithdraw) {
        await onWithdraw(current.decisionId);
      } else {
        await getGenfeedDesktopBridge()?.studio?.withdrawDecision(
          current.decisionId,
        );
      }
      setReason('');
      setSelectedOptionId(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement
    ) {
      return;
    }

    if (event.key === 'j' && clampedIndex < items.length - 1) {
      event.preventDefault();
      setActiveId(items[clampedIndex + 1].decisionId);
      setReason('');
      setSelectedOptionId(null);
      setErrorMessage(null);
      return;
    }

    if (event.key === 'k' && clampedIndex > 0) {
      event.preventDefault();
      setActiveId(items[clampedIndex - 1].decisionId);
      setReason('');
      setSelectedOptionId(null);
      setErrorMessage(null);
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const index = current.options.findIndex(
        (item) => item.id === resolvedOption?.id,
      );
      const option =
        current.options[index + (event.key === 'ArrowDown' ? 1 : -1)];
      if (option) {
        event.preventDefault();
        setSelectedOptionId(option.id);
        setErrorMessage(null);
      }
      return;
    }

    if (DIGIT_KEY_PATTERN.test(event.key)) {
      const option = current.options[Number.parseInt(event.key, 10) - 1];
      if (option) {
        event.preventDefault();
        setSelectedOptionId(option.id);
        setErrorMessage(null);
      }
      return;
    }

    if (
      event.key === 'Enter' &&
      resolvedOption &&
      !(
        event.target instanceof Element &&
        event.target.closest('button:not([role="radio"])')
      )
    ) {
      event.preventDefault();
      void submitAnswer(resolvedOption.id);
    }
  };

  return (
    <section
      aria-label={translate('ariaLabel')}
      className={cn(
        'border-b border-border bg-card/60 p-4 focus:outline-hidden',
        className,
      )}
      data-testid="agent-creative-decision-inbox"
      onKeyDown={handleKeyDown}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge shape="pill" size="sm" variant="default">
            {translate('needsYou', { count: items.length })}
          </Badge>
          <Text variant="eyebrow">
            {translate(getDecisionKindKey(current.kind))}
          </Text>
        </div>
        <span className="text-2xs text-muted-foreground">
          {translate('keysHint', {
            current: clampedIndex + 1,
            optionsCount: Math.min(9, current.options.length),
            total: items.length,
          })}
        </span>
      </div>

      <h3 className="mt-2 text-sm font-semibold text-foreground">
        {current.title}
      </h3>
      {current.description ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {current.description}
        </p>
      ) : null}

      <OptionTileGroup
        ariaLabel={current.title}
        className="mt-3"
        columns={1}
        onValueChange={(value) => {
          setSelectedOptionId(value);
          setErrorMessage(null);
        }}
        value={resolvedOption?.id}
      >
        {current.options.map((option, index) => (
          <OptionTile
            description={option.description}
            icon={
              <span className="flex items-center gap-2">
                <span className="flex size-5 shrink-0 items-center justify-center rounded border border-border text-2xs font-semibold text-muted-foreground">
                  {index + 1}
                </span>
                {option.previewUrl ? (
                  <span className="relative block size-10 shrink-0 overflow-hidden rounded border border-border">
                    <NextImage
                      alt={option.label}
                      className="object-cover"
                      fill
                      sizes="40px"
                      src={option.previewUrl}
                      unoptimized
                    />
                  </span>
                ) : null}
              </span>
            }
            key={option.id}
            size="sm"
            title={option.label}
            value={option.id}
          />
        ))}
      </OptionTileGroup>

      {resolvedOption?.requireReason ? (
        <div className="mt-2.5">
          <Input
            aria-label={translate('reasonLabel')}
            onChange={(event) => {
              setReason(event.target.value);
              setErrorMessage(null);
            }}
            placeholder={translate('reasonPlaceholder')}
            type="text"
            value={reason}
          />
        </div>
      ) : null}

      {errorMessage ? (
        <InlineMessage size="xs" tone="error" className="mt-1.5">
          {errorMessage}
        </InlineMessage>
      ) : null}

      <div className="mt-3 flex items-center justify-between gap-2">
        <Button
          disabled={!resolvedOption || isSubmitting}
          onClick={() => void submitAnswer()}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
          withWrapper={false}
        >
          <Check className="mr-1 size-3.5" />
          {translate('confirm')}
        </Button>
        <Button
          disabled={isSubmitting}
          onClick={() => void handleWithdraw()}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <X className="mr-1 size-3.5" />
          {translate('dismiss')}
        </Button>
      </div>
    </section>
  );
}
