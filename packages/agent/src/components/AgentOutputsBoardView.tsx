'use client';

import { AgentMediaArtifactPreview } from '@genfeedai/agent/components/AgentMediaArtifactPreview';
import { AgentTextArtifactPreview } from '@genfeedai/agent/components/AgentTextArtifactPreview';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  extractThreadOutputs,
  type ThreadOutputFormatCategory,
  type ThreadOutputGroup,
  type ThreadOutputVariant,
} from '@genfeedai/agent/utils/extract-thread-outputs';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Check, Copy, MessageSquare, Star } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';

type BoardFilter = 'all' | ThreadOutputFormatCategory;

const BOARD_FILTERS: ReadonlyArray<{ id: BoardFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'visual', label: 'Visuals' },
  { id: 'copy', label: 'Copy' },
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
];

export interface AgentOutputsBoardViewProps {
  className?: string;
  onOutputAction?: (
    action: 'copy' | 'pin' | 'refine',
    variantId: string,
  ) => void;
}

function buildRefinePrompt(
  group: ThreadOutputGroup,
  variant: ThreadOutputVariant,
): string {
  const label = variant.title ?? group.title;
  return variant.url
    ? `Refine ${label} (${variant.url}): `
    : `Refine ${label} (v${group.versionNumber ?? 1}): `;
}

export function AgentOutputsBoardView({
  className,
  onOutputAction,
}: AgentOutputsBoardViewProps): ReactElement {
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const messages = useAgentChatStore((s) => s.messages);
  const focusedOutputId = useAgentChatStore((s) => s.focusedOutputId);
  const pinnedVariantIds = useAgentChatStore((s) => s.pinnedVariantIds);
  const togglePinnedVariant = useAgentChatStore((s) => s.togglePinnedVariant);
  const seedComposer = useAgentChatStore((s) => s.seedComposer);
  const setFocusedOutputId = useAgentChatStore((s) => s.setFocusedOutputId);

  const [filter, setFilter] = useState<BoardFilter>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const outputs = useMemo(() => extractThreadOutputs(messages), [messages]);
  const filteredGroups = useMemo(
    () =>
      filter === 'all'
        ? outputs
        : outputs.filter((group) => group.formatCategory === filter),
    [filter, outputs],
  );

  const handleCopy = (variant: ThreadOutputVariant): void => {
    const payload =
      variant.threadSegments?.join('\n\n') ??
      variant.textContent ??
      variant.url ??
      '';
    if (!payload) {
      return;
    }
    void navigator.clipboard?.writeText(payload).catch(() => undefined);
    setCopiedId(variant.id);
    onOutputAction?.('copy', variant.id);
  };

  if (outputs.length === 0) {
    return (
      <section
        className={cn(
          'flex h-full flex-col items-center justify-center p-6 text-center',
          className,
        )}
        data-testid="agent-outputs-board-empty"
      >
        <EmptyState
          description="Generate visuals, threads, or clips in chat to compare variations side by side here."
          title="Variations Board is ready"
        />
      </section>
    );
  }

  return (
    <section
      className={cn('flex h-full min-h-0 flex-col', className)}
      data-testid="agent-outputs-board"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1" role="tablist">
          {BOARD_FILTERS.map((item) => {
            const count =
              item.id === 'all'
                ? outputs.length
                : outputs.filter((g) => g.formatCategory === item.id).length;
            if (item.id !== 'all' && count === 0) {
              return null;
            }
            const isActive = filter === item.id;
            return (
              <button
                aria-selected={isActive}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  isActive
                    ? 'bg-secondary text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
                key={item.id}
                onClick={() => setFilter(item.id)}
                role="tab"
                type="button"
              >
                {item.label} ({count})
              </button>
            );
          })}
        </div>
        <span className="text-xs text-muted-foreground">
          {Object.keys(pinnedVariantIds).length} starred
        </span>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {filteredGroups.map((group) => {
          const pinnedId = pinnedVariantIds[group.id];
          return (
            <div
              className={cn(
                'space-y-2.5 rounded-card border border-border bg-card/40 p-3',
                focusedOutputId === group.id && 'ring-1 ring-primary',
              )}
              data-testid={`board-group-${group.id}`}
              key={group.id}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <h3 className="truncate text-sm font-semibold text-foreground">
                    {group.title}
                  </h3>
                  <span className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    v{group.versionNumber ?? 1}
                  </span>
                </div>
                <span className="text-xs text-muted-foreground">
                  {group.variants.length}{' '}
                  {group.variants.length === 1 ? 'variation' : 'variations'}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {group.variants.map((variant, index) => {
                  const isPinned = pinnedId === variant.id;
                  const isFocused = focusedOutputId === variant.id;
                  return (
                    <article
                      className={cn(
                        'flex flex-col justify-between gap-2 rounded-lg border border-border bg-card p-2.5 transition-colors',
                        isPinned && 'border-primary/70',
                        isFocused && 'ring-1 ring-primary',
                      )}
                      data-testid={`board-variant-${variant.id}`}
                      key={variant.id}
                      onClick={() => setFocusedOutputId(variant.id)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-foreground">
                          {variant.title ?? `Variant ${index + 1}`}
                        </span>
                        <button
                          aria-label={
                            isPinned ? 'Unstar variation' : 'Star variation'
                          }
                          aria-pressed={isPinned}
                          className={cn(
                            'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors',
                            isPinned
                              ? 'bg-primary/15 text-primary'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                          onClick={(event) => {
                            event.stopPropagation();
                            togglePinnedVariant(group.id, variant.id);
                            onOutputAction?.('pin', variant.id);
                          }}
                          type="button"
                        >
                          <Star
                            className={cn(
                              'size-3.5',
                              isPinned && 'fill-current',
                            )}
                          />
                          {isPinned ? 'Winner' : 'Pick'}
                        </button>
                      </div>

                      <div className="min-h-0">
                        {variant.kind === 'text' ? (
                          <AgentTextArtifactPreview
                            data={{
                              brandId: variant.brandId,
                              content: variant.textContent ?? '',
                              contentFormat: variant.contentFormat,
                              credentialId: variant.credentialId,
                              platform: variant.platform,
                              preheader: variant.preheader,
                              subject: variant.subject,
                              threadSegments: variant.threadSegments,
                              title: variant.title ?? group.title,
                            }}
                          />
                        ) : variant.url ? (
                          <AgentMediaArtifactPreview
                            assets={[
                              {
                                kind: variant.kind,
                                title: variant.title ?? group.title,
                                url: variant.url,
                              },
                            ]}
                            displayMode="featured"
                            title={variant.title ?? group.title}
                          />
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
                        <Button
                          onClick={(event) => {
                            event.stopPropagation();
                            seedComposer(
                              buildRefinePrompt(group, variant),
                              activeThreadId,
                            );
                            onOutputAction?.('refine', variant.id);
                          }}
                          size={ButtonSize.SM}
                          variant={ButtonVariant.SECONDARY}
                          withWrapper={false}
                        >
                          <MessageSquare className="size-3.5" />
                          Refine
                        </Button>
                        <Button
                          onClick={(event) => {
                            event.stopPropagation();
                            handleCopy(variant);
                          }}
                          size={ButtonSize.SM}
                          variant={ButtonVariant.GHOST}
                          withWrapper={false}
                        >
                          {copiedId === variant.id ? (
                            <Check className="size-3.5 text-success" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                          {copiedId === variant.id ? 'Copied' : 'Copy'}
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
