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
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardTone,
  CardVariant,
} from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import {
  OptionSelect,
  type OptionSelectOption,
} from '@ui/primitives/option-select';
import { Check, Copy, MessageSquare, Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo, useState } from 'react';

type BoardFilter = 'all' | ThreadOutputFormatCategory;

const BOARD_FILTER_IDS: readonly BoardFilter[] = [
  'all',
  'visual',
  'copy',
  'video',
  'audio',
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
  const translate = useTranslations('agent.variations');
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

  const filterOptions = useMemo<readonly OptionSelectOption[]>(() => {
    const labelByFilter: Record<BoardFilter, string> = {
      all: translate('filterAll'),
      audio: translate('filterAudio'),
      copy: translate('filterCopy'),
      video: translate('filterVideo'),
      visual: translate('filterVisual'),
    };

    return BOARD_FILTER_IDS.flatMap((id) => {
      const count =
        id === 'all'
          ? outputs.length
          : outputs.filter((group) => group.formatCategory === id).length;
      if (id !== 'all' && count === 0) {
        return [];
      }
      return [
        {
          label: translate('filterLabelWithCount', {
            count,
            label: labelByFilter[id],
          }),
          value: id,
        },
      ];
    });
  }, [outputs, translate]);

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
          description={translate('emptyDescription')}
          title={translate('emptyTitle')}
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
        <OptionSelect
          ariaLabel={translate('filterAria')}
          className="h-7 text-xs"
          onValueChange={(value) => setFilter(value as BoardFilter)}
          options={filterOptions}
          testId="board-format-filter"
          value={filter}
        />
        <span className="text-xs text-muted-foreground">
          {translate('starredCount', {
            count: Object.keys(pinnedVariantIds).length,
          })}
        </span>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {filteredGroups.map((group) => {
          const pinnedId = pinnedVariantIds[group.id];
          return (
            <section
              className="space-y-2.5"
              data-testid={`board-group-${group.id}`}
              key={group.id}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <h3 className="truncate text-sm font-semibold text-foreground">
                    {group.title}
                  </h3>
                  <Badge isMono size="sm" variant="secondary">
                    {translate('version', {
                      version: group.versionNumber ?? 1,
                    })}
                  </Badge>
                </div>
                <span className="text-xs text-muted-foreground">
                  {translate('variantCount', { count: group.variants.length })}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {group.variants.map((variant, index) => {
                  const isPinned = pinnedId === variant.id;
                  const isFocused = focusedOutputId === variant.id;
                  const variantLabel =
                    variant.title ??
                    translate('variantFallback', { number: index + 1 });
                  return (
                    <Card
                      as="article"
                      data-testid={`board-variant-${variant.id}`}
                      gap={CardGap.SM}
                      isSelected={isFocused}
                      key={variant.id}
                      padding={CardPadding.SM}
                      tone={isPinned ? CardTone.SUCCESS : undefined}
                      variant={CardVariant.BORDERED}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Button
                          className="min-w-0 justify-start text-left"
                          onClick={() => setFocusedOutputId(variant.id)}
                          size={ButtonSize.SM}
                          variant={ButtonVariant.GHOST}
                          withWrapper={false}
                        >
                          <span className="truncate">{variantLabel}</span>
                        </Button>
                        <Button
                          ariaLabel={
                            isPinned
                              ? translate('unstarVariation')
                              : translate('starVariation')
                          }
                          aria-pressed={isPinned}
                          onClick={() => {
                            togglePinnedVariant(group.id, variant.id);
                            onOutputAction?.('pin', variant.id);
                          }}
                          size={ButtonSize.SM}
                          variant={
                            isPinned
                              ? ButtonVariant.SECONDARY
                              : ButtonVariant.GHOST
                          }
                          withWrapper={false}
                        >
                          <Star
                            className={cn(
                              'size-3.5',
                              isPinned && 'fill-current',
                            )}
                          />
                          {isPinned ? translate('winner') : translate('pick')}
                        </Button>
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
                          onClick={() => {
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
                          {translate('refine')}
                        </Button>
                        <Button
                          onClick={() => handleCopy(variant)}
                          size={ButtonSize.SM}
                          variant={ButtonVariant.GHOST}
                          withWrapper={false}
                        >
                          {copiedId === variant.id ? (
                            <Check className="size-3.5 text-success" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                          {copiedId === variant.id
                            ? translate('copied')
                            : translate('copy')}
                        </Button>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
