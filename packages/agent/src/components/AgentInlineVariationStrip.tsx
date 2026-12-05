'use client';

import { AgentMediaArtifactPreview } from '@genfeedai/agent/components/AgentMediaArtifactPreview';
import { AgentTextArtifactPreview } from '@genfeedai/agent/components/AgentTextArtifactPreview';
import {
  type AgentOutputLayoutMode,
  useAgentChatStore,
} from '@genfeedai/agent/stores/agent-chat.store';
import {
  extractThreadOutputs,
  type ThreadOutputGroup,
} from '@genfeedai/agent/utils/extract-thread-outputs';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  LayoutGrid,
  MessageSquare,
  Star,
} from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';

export interface AgentInlineVariationStripProps {
  onExpandMode?: (mode: AgentOutputLayoutMode) => void;
}

/**
 * Renders generated variations directly in line with the conversation:
 * - In `focus` mode: full interactive variation carousel with Prev/Next,
 *   Pick Winner, Refine, and 1-click Expand to Studio or Board.
 * - In `studio` / `board` modes: compact clickable chips synced with the
 *   right-hand stage (`focusedOutputId`).
 */
const EMPTY_MESSAGES: never[] = [];
const EMPTY_PINNED_VARIANTS: Record<string, string> = {};

export function AgentInlineVariationStrip({
  onExpandMode,
}: AgentInlineVariationStripProps): ReactElement | null {
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const messages = useAgentChatStore((s) => s.messages ?? EMPTY_MESSAGES);
  const outputLayoutMode = useAgentChatStore(
    (s) => s.outputLayoutMode ?? 'studio',
  );
  const setOutputLayoutMode = useAgentChatStore((s) => s.setOutputLayoutMode);
  const focusedOutputId = useAgentChatStore((s) => s.focusedOutputId ?? null);
  const setFocusedOutputId = useAgentChatStore((s) => s.setFocusedOutputId);
  const pinnedVariantIds = useAgentChatStore(
    (s) => s.pinnedVariantIds ?? EMPTY_PINNED_VARIANTS,
  );
  const togglePinnedVariant = useAgentChatStore((s) => s.togglePinnedVariant);
  const seedComposer = useAgentChatStore((s) => s.seedComposer);

  const outputs = useMemo(() => extractThreadOutputs(messages), [messages]);
  const [groupIndex, setGroupIndex] = useState(0);
  const [variantIndex, setVariantIndex] = useState(0);

  if (outputs.length === 0) {
    return null;
  }

  const expandTo = (mode: AgentOutputLayoutMode): void => {
    setOutputLayoutMode(mode);
    onExpandMode?.(mode);
  };

  if (outputLayoutMode !== 'focus') {
    return (
      <div
        className="flex flex-wrap items-center gap-1.5 px-4 pb-2"
        data-testid="agent-inline-output-chips"
      >
        {outputs.map((group) => {
          const isFocused = focusedOutputId === group.id;
          return (
            <button
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                isFocused
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border bg-secondary/70 text-muted-foreground hover:text-foreground',
              )}
              key={group.id}
              onClick={() => setFocusedOutputId(group.id)}
              type="button"
            >
              <span>{group.title}</span>
              <span className="font-mono text-[10px] opacity-75">
                v{group.versionNumber ?? 1} · {group.variants.length}
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  const safeGroupIdx = Math.min(groupIndex, outputs.length - 1);
  const activeGroup: ThreadOutputGroup = outputs[safeGroupIdx];
  const safeVariantIdx = Math.min(
    variantIndex,
    activeGroup.variants.length - 1,
  );
  const activeVariant = activeGroup.variants[safeVariantIdx];
  const isPinned = pinnedVariantIds[activeGroup.id] === activeVariant.id;

  return (
    <div
      className="mx-4 mb-2 rounded-card border border-border bg-card p-3"
      data-testid="agent-inline-variation-carousel"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            {activeGroup.title}
          </span>
          <span className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            v{activeGroup.versionNumber ?? 1}
          </span>
          <span className="text-xs text-muted-foreground">
            {safeVariantIdx + 1} / {activeGroup.variants.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {activeGroup.variants.length > 1 ? (
            <>
              <Button
                ariaLabel="Previous variation"
                onClick={() =>
                  setVariantIndex(
                    (safeVariantIdx - 1 + activeGroup.variants.length) %
                      activeGroup.variants.length,
                  )
                }
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
                withWrapper={false}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <Button
                ariaLabel="Next variation"
                onClick={() =>
                  setVariantIndex(
                    (safeVariantIdx + 1) % activeGroup.variants.length,
                  )
                }
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
                withWrapper={false}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </>
          ) : null}
          {outputs.length > 1 ? (
            <Button
              onClick={() => {
                setGroupIndex((safeGroupIdx + 1) % outputs.length);
                setVariantIndex(0);
              }}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              Next output ({safeGroupIdx + 1}/{outputs.length})
            </Button>
          ) : null}
          <Button
            onClick={() => expandTo('studio')}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Columns2 className="size-3.5" />
            Studio
          </Button>
          <Button
            onClick={() => expandTo('board')}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <LayoutGrid className="size-3.5" />
            Board
          </Button>
        </div>
      </div>

      {activeVariant.kind === 'text' ? (
        <AgentTextArtifactPreview
          data={{
            brandId: activeVariant.brandId,
            content: activeVariant.textContent ?? '',
            contentFormat: activeVariant.contentFormat,
            credentialId: activeVariant.credentialId,
            platform: activeVariant.platform,
            preheader: activeVariant.preheader,
            subject: activeVariant.subject,
            threadSegments: activeVariant.threadSegments,
            title: activeVariant.title ?? activeGroup.title,
          }}
        />
      ) : activeVariant.url ? (
        <AgentMediaArtifactPreview
          assets={[
            {
              kind: activeVariant.kind,
              title: activeVariant.title ?? activeGroup.title,
              url: activeVariant.url,
            },
          ]}
          displayMode="featured"
          title={activeVariant.title ?? activeGroup.title}
        />
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2">
        <Button
          onClick={() => togglePinnedVariant(activeGroup.id, activeVariant.id)}
          size={ButtonSize.SM}
          variant={isPinned ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          <Star className={cn('size-3.5', isPinned && 'fill-current')} />
          {isPinned ? 'Winner picked' : 'Pick winner'}
        </Button>
        <Button
          onClick={() =>
            seedComposer(
              `Refine ${activeVariant.title ?? activeGroup.title} (v${activeGroup.versionNumber ?? 1}): `,
              activeThreadId,
            )
          }
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <MessageSquare className="size-3.5" />
          Refine in chat
        </Button>
      </div>
    </div>
  );
}
