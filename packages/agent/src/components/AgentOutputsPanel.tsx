import { AgentMediaArtifactPreview } from '@genfeedai/agent/components/AgentMediaArtifactPreview';
import { AgentTextArtifactPreview } from '@genfeedai/agent/components/AgentTextArtifactPreview';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import type {
  ThreadOutputGroup,
  ThreadOutputVariant,
} from '@genfeedai/agent/utils/extract-thread-outputs';
import { extractThreadOutputs } from '@genfeedai/agent/utils/extract-thread-outputs';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { SELECTED_SURFACE_CLASS } from '@ui/styles/card-surface';
import { Text } from '@ui/typography/text';
import {
  Check,
  Columns3,
  Download,
  ExternalLink,
  FileText,
  Image,
  MessageSquare,
  Music,
  Square,
  Video,
} from 'lucide-react';
import NextImage from 'next/image';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { useMemo, useState } from 'react';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

interface AgentOutputsPanelProps {
  className?: string;
  emptyDescription?: string;
  emptyTitle?: string;
  mode?: 'compact' | 'standard';
}

const REFINE_EXCERPT_MAX_LENGTH = 80;

/**
 * Seeds the composer with a short pointer to the selected output, not its full
 * body: the output already lives in this thread, so the agent only needs to
 * know which one the next instruction is about.
 */
function buildRefineContent(
  group: ThreadOutputGroup,
  variant: ThreadOutputVariant,
): string {
  const reference = buildVariantReference(group, variant);
  const isAmbiguous = group.variants.some(
    (other) =>
      other.id !== variant.id &&
      buildVariantReference(group, other) === reference,
  );

  return isAmbiguous
    ? `Refine variant ${group.variants.indexOf(variant) + 1} of ${reference}: `
    : `Refine ${reference}: `;
}

function buildVariantReference(
  group: ThreadOutputGroup,
  variant: ThreadOutputVariant,
): string {
  const label = variant.title ?? group.title;

  if (variant.kind === 'text' && variant.textContent) {
    const source = (variant.threadSegments?.[0] ?? variant.textContent)
      .replace(WHITESPACE_RUNS_PATTERN, ' ')
      .trim();
    const excerpt =
      source.length > REFINE_EXCERPT_MAX_LENGTH
        ? `${source.slice(0, REFINE_EXCERPT_MAX_LENGTH).trimEnd()}…`
        : source;
    return `the ${label} ("${excerpt}")`;
  }

  return variant.url ? `${label} (${variant.url})` : label;
}

function getVariantLabel(
  group: ThreadOutputGroup,
  variant: ThreadOutputVariant,
  index: number,
): string {
  if (variant.kind === 'text') {
    return variant.title ?? `Text ${index + 1}`;
  }

  const label = group.variants.length > 1 ? `Variant ${index + 1}` : 'Preview';
  return variant.title?.trim() ? `${label} · ${variant.title}` : label;
}

function renderVariantPreview(
  group: ThreadOutputGroup,
  variant: ThreadOutputVariant,
  noPreviewLabel: string,
): ReactElement {
  if (variant.kind === 'text') {
    return (
      <AgentTextArtifactPreview
        data={{
          content: variant.textContent ?? '',
          brandId: variant.brandId,
          credentialId: variant.credentialId,
          contentFormat: variant.contentFormat,
          platform: variant.platform,
          preheader: variant.preheader,
          subject: variant.subject,
          threadSegments: variant.threadSegments,
          title: variant.title ?? group.title,
        }}
      />
    );
  }

  if (variant.url) {
    return (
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
    );
  }

  return <EmptyState title={noPreviewLabel} />;
}

function VariantIcon({
  kind,
}: {
  kind: ThreadOutputVariant['kind'];
}): ReactElement {
  if (kind === 'video') {
    return <Video className="size-4 text-primary/80" />;
  }

  if (kind === 'audio') {
    return <Music className="size-4 text-primary/80" />;
  }

  if (kind === 'text') {
    return <FileText className="size-4 text-primary/80" />;
  }

  return <Image className="size-4 text-primary/80" />;
}

export function AgentOutputsPanel({
  className,
  emptyDescription = 'Generated images, videos, audio, and text will accumulate here.',
  emptyTitle = 'No outputs yet',
  mode = 'standard',
}: AgentOutputsPanelProps): ReactElement {
  const translate = useTranslations('agent.outputsPanel');
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const messages = useAgentChatStore((s) => s.messages);
  const focusedOutputId = useAgentChatStore((s) => s.focusedOutputId);
  const setFocusedOutputId = useAgentChatStore((s) => s.setFocusedOutputId);
  const seedComposer = useAgentChatStore((s) => s.seedComposer);
  const outputs = useMemo(() => extractThreadOutputs(messages), [messages]);
  const [heldGroupId, setHeldGroupId] = useState<string | null>(null);
  const [heldVariantId, setHeldVariantId] = useState<string | null>(null);
  const [inspectorView, setInspectorView] = useState<'compare' | 'single'>(
    'single',
  );

  // Conversation chips and panel picks share one focus, so the latest wins.
  const focusedGroup = focusedOutputId
    ? (outputs.find(
        (group) =>
          group.id === focusedOutputId ||
          group.variants.some((variant) => variant.id === focusedOutputId),
      ) ?? null)
    : null;

  // A pick that no longer exists falls back to the first group and variant.
  const selectedGroup =
    focusedGroup ??
    outputs.find((group) => group.id === heldGroupId) ??
    outputs[0] ??
    null;
  const selectedVariant =
    selectedGroup?.variants.find((variant) => variant.id === focusedOutputId) ??
    selectedGroup?.variants.find((variant) => variant.id === heldVariantId) ??
    selectedGroup?.variants[0] ??
    null;
  const selectedGroupId = selectedGroup?.id ?? null;
  const selectedVariantId = selectedVariant?.id ?? null;
  // Keep the resolved pick, so older outputs loading in ahead of it do not
  // move the selection to a different group.
  if (heldGroupId !== selectedGroupId) {
    setHeldGroupId(selectedGroupId);
  }
  if (heldVariantId !== selectedVariantId) {
    setHeldVariantId(selectedVariantId);
  }
  const visualVariants =
    selectedGroup?.variants.filter(
      (
        variant,
      ): variant is ThreadOutputVariant & {
        kind: 'image' | 'video';
        url: string;
      } =>
        (variant.kind === 'image' || variant.kind === 'video') &&
        typeof variant.url === 'string' &&
        variant.url.length > 0,
    ) ?? [];
  const canCompareVisuals = visualVariants.length > 1;
  const activeInspectorView =
    canCompareVisuals && inspectorView === 'compare' ? 'compare' : 'single';
  const isCompact = mode === 'compact';

  if (outputs.length === 0) {
    return (
      <section
        className={cn(
          'flex h-full flex-col items-center justify-center p-6 text-center',
          className,
        )}
      >
        <div className="gen-shell-empty-state w-full max-w-sm rounded-card px-6 py-7">
          <div className="gen-shell-surface mx-auto flex size-14 items-center justify-center rounded-lg">
            <Image className="size-5 text-muted-foreground" />
          </div>
          <Text as="p" variant="eyebrow" className="mt-4">
            {translate('outputs')}
          </Text>
          <h2 className="mt-3 text-lg font-semibold tracking-tight text-foreground">
            {emptyTitle}
          </h2>
          <p className="mt-2 text-sm leading-6 text-foreground/60">
            {emptyDescription}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className={cn('flex flex-col', className)}>
      <div
        className={cn(
          'gen-shell-toolbar shrink-0 p-4',
          isCompact ? 'space-y-3' : 'space-y-4',
        )}
      >
        <div className="flex items-start justify-between gap-3">
          {/* Every host (context sidebar, dock tab, mobile drawer) already
              titles this panel "Outputs"; lead with the selected group. */}
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-foreground">
              {selectedGroup?.title}
            </h2>
            {selectedGroup?.description ? (
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                {selectedGroup.description}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {canCompareVisuals ? (
              <Button
                onClick={() =>
                  setInspectorView(
                    activeInspectorView === 'compare' ? 'single' : 'compare',
                  )
                }
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                {activeInspectorView === 'compare' ? (
                  <>
                    <Square className="mr-1 size-3.5" />
                    {translate('single')}
                  </>
                ) : (
                  <>
                    <Columns3 className="mr-1 size-3.5" />
                    {translate('compare')}
                  </>
                )}
              </Button>
            ) : null}
            <span
              className="gen-shell-chip shrink-0 px-2.5 py-1 text-2xs"
              data-tone="neutral"
            >
              {translate('variantCount', {
                count: selectedGroup?.variants.length ?? 0,
              })}
            </span>
          </div>
        </div>

        {selectedGroup && activeInspectorView === 'compare' ? (
          <div
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
            data-testid="agent-outputs-compare-grid"
          >
            {visualVariants.map((variant, index) => {
              const isSelected = variant.id === selectedVariantId;
              return (
                <div
                  key={variant.id}
                  className={cn(
                    'gen-shell-surface flex flex-col gap-2 rounded-card border p-2',
                    isSelected ? SELECTED_SURFACE_CLASS : 'border-border',
                  )}
                >
                  {variant.url ? (
                    <AgentMediaArtifactPreview
                      assets={[
                        {
                          kind: variant.kind,
                          title: variant.title ?? selectedGroup.title,
                          url: variant.url,
                        },
                      ]}
                      displayMode="featured"
                      title={variant.title ?? selectedGroup.title}
                    />
                  ) : null}
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">
                      {getVariantLabel(selectedGroup, variant, index)}
                    </span>
                    <Button
                      onClick={() => {
                        setFocusedOutputId(variant.id);
                        seedComposer(
                          `Use ${getVariantLabel(selectedGroup, variant, index)} (${variant.url ?? ''}): `,
                          activeThreadId,
                        );
                      }}
                      size={ButtonSize.SM}
                      variant={ButtonVariant.SECONDARY}
                      withWrapper={false}
                    >
                      <Check className="mr-1 size-3.5" />
                      {translate('pick')}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : selectedGroup && selectedVariant ? (
          renderVariantPreview(
            selectedGroup,
            selectedVariant,
            translate('noPreview'),
          )
        ) : null}

        {selectedGroup && selectedGroup.variants.length > 1 ? (
          <div className="flex flex-wrap gap-2">
            <SegmentedControl
              ariaLabel={selectedGroup.title}
              onValueChange={setFocusedOutputId}
              options={selectedGroup.variants.map((variant, index) => ({
                icon: <VariantIcon kind={variant.kind} />,
                label: getVariantLabel(selectedGroup, variant, index),
                value: variant.id,
              }))}
              size="sm"
              value={selectedVariantId ?? undefined}
            />
          </div>
        ) : null}

        {selectedGroup && selectedVariant ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
              onClick={() =>
                seedComposer(
                  buildRefineContent(selectedGroup, selectedVariant),
                  activeThreadId,
                )
              }
            >
              <MessageSquare className="mr-1.5 size-4" />
              {translate('refine')}
            </Button>

            {selectedVariant.url ? (
              <>
                <a
                  href={selectedVariant.url}
                  download
                  className="gen-shell-control inline-flex h-9 items-center rounded-xl px-3 text-xs font-semibold"
                >
                  <Download className="mr-1.5 size-4" />
                  {translate('download')}
                </a>
                <a
                  href={selectedVariant.url}
                  target="_blank"
                  rel="noreferrer"
                  className="gen-shell-control inline-flex h-9 items-center rounded-xl px-3 text-xs font-semibold"
                >
                  <ExternalLink className="mr-1.5 size-4" />
                  {translate('openAsset')}
                </a>
              </>
            ) : null}

            {selectedGroup.ctas
              .filter((cta) => cta.href)
              .slice(0, isCompact ? 1 : 2)
              .map((cta) => (
                <a
                  key={`${selectedGroup.id}-${cta.label}`}
                  href={cta.href}
                  target="_blank"
                  rel="noreferrer"
                  className="gen-shell-control inline-flex h-9 items-center rounded-xl px-3 text-xs font-semibold"
                >
                  <ExternalLink className="mr-1.5 size-4" />
                  {cta.label}
                </a>
              ))}
          </div>
        ) : null}
      </div>

      <div className="px-4 py-3">
        <div className="space-y-2.5">
          {outputs.map((group) => {
            const previewVariant = group.variants[0];
            return (
              <Button
                key={group.id}
                variant={ButtonVariant.UNSTYLED}
                withWrapper={false}
                onClick={() => setFocusedOutputId(previewVariant.id)}
                textTransform="none"
                className="gen-shell-surface flex w-full items-start gap-3 rounded-card p-3.5 text-left transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                data-active={group.id === selectedGroupId ? 'true' : 'false'}
              >
                <div className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border">
                  <VariantIcon kind={previewVariant.kind} />
                  {previewVariant.thumbnailUrl ||
                  (previewVariant.kind === 'image' && previewVariant.url) ? (
                    <NextImage
                      width={64}
                      height={64}
                      unoptimized
                      src={
                        previewVariant.thumbnailUrl || previewVariant.url || ''
                      }
                      alt=""
                      className="absolute inset-0 size-full object-cover"
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 break-words text-sm font-semibold tracking-normal text-foreground">
                      {group.title}
                    </p>
                    {group.status ? (
                      // ui-guard-allow:eyebrow-hand-built -- status chip, coloured by gen-shell-chip
                      <span
                        className="gen-shell-chip px-2 py-0.5 text-2xs uppercase tracking-label"
                        data-tone="neutral"
                      >
                        {group.status}
                      </span>
                    ) : null}
                  </div>
                  {group.description ? (
                    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {group.description}
                    </p>
                  ) : null}
                  <p className="mt-2 text-2xs text-muted-foreground">
                    {translate('variantMeta', {
                      count: group.variants.length,
                      kind: previewVariant.kind,
                    })}
                  </p>
                </div>
              </Button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
