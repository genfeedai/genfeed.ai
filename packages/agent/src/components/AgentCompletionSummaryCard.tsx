import { AgentCardCollapseToggle } from '@genfeedai/agent/components/AgentCardCollapseToggle';
import { AgentMediaArtifactPreview } from '@genfeedai/agent/components/AgentMediaArtifactPreview';
import {
  AGENT_CONVERSATION_INLINE_ROW_CLASS,
  AGENT_CONVERSATION_SURFACE_CLASS,
} from '@genfeedai/agent/constants/conversation-layout.constant';
import { useOpenAgentResult } from '@genfeedai/agent/hooks/use-open-agent-result';
import { useWorkflowCanvasHref } from '@genfeedai/agent/hooks/use-workflow-canvas-href';
import type {
  AgentUiActionCta,
  AgentUiActionHandler,
  AgentUiActionOf,
  AgentUiActionOutputVariant,
} from '@genfeedai/agent/models/agent-chat.model';
import { extractTrendsPlatform } from '@genfeedai/agent/utils/extract-trends-platform';
import { normalizeAgentAppHref } from '@genfeedai/agent/utils/normalize-agent-app-href';
import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  DISCOVERY_MARKET_TRENDS_HREF,
  parseScopedAppPath,
} from '@genfeedai/contracts/constants';
import { keyListItems } from '@genfeedai/helpers/ui/list/key-list-items';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import {
  CircleCheck,
  Clipboard,
  Frown,
  Image,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Video,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo, useState } from 'react';

interface AgentCompletionSummaryCardProps {
  action: AgentUiActionOf<'completion_summary_card'>;
  onCopy?: (content: string) => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
  onUiAction?: AgentUiActionHandler;
}

function renderOutputPreview(
  variant: AgentUiActionOutputVariant,
): ReactElement | null {
  if (variant.kind !== 'text' && variant.url) {
    return (
      <AgentMediaArtifactPreview
        assets={[
          { kind: variant.kind, title: variant.title, url: variant.url },
        ]}
        displayMode="featured"
      />
    );
  }

  if (variant.kind === 'text' && variant.textContent) {
    return (
      <Card
        bodyClassName="h-full justify-between"
        className="aspect-square"
        padding={CardPadding.SM}
        variant={CardVariant.INSET}
      >
        <Text as="div" variant="eyebrow" className="flex items-center gap-2">
          <Sparkles className="size-3.5" />
          {variant.title ?? 'Text'}
        </Text>
        <p className="line-clamp-6 whitespace-pre-wrap text-sm leading-5 text-foreground/90">
          {variant.textContent}
        </p>
      </Card>
    );
  }

  return null;
}

function CompletionActionButton({
  cta,
  isPrimary = false,
  onUiAction,
  size = 'default',
}: {
  cta: AgentUiActionCta;
  isPrimary?: boolean;
  onUiAction?: AgentUiActionHandler;
  size?: 'default' | 'compact';
}): ReactElement {
  const toCanvasHref = useWorkflowCanvasHref();
  // Always go through Button so global `a { color }` rules cannot paint
  // black text on dark card chrome (raw anchors were unreadable).
  const buttonSize = size === 'compact' ? ButtonSize.SM : ButtonSize.DEFAULT;
  const variant = isPrimary ? ButtonVariant.SECONDARY : ButtonVariant.GHOST;
  const className = cn(
    'shrink-0 font-medium text-foreground',
    size === 'compact' && 'h-7 px-2.5 text-xs',
  );

  if (cta.href) {
    const href = toCanvasHref(normalizeAgentAppHref(cta.href) ?? cta.href);
    return (
      <Button
        asChild
        size={buttonSize}
        variant={variant}
        withWrapper={false}
        className={className}
      >
        <Link href={href}>{cta.label}</Link>
      </Button>
    );
  }

  return (
    <Button
      size={buttonSize}
      variant={variant}
      withWrapper={false}
      onClick={() => {
        if (!cta.action) {
          return;
        }
        void onUiAction?.(cta.action, cta.payload);
      }}
      className={className}
    >
      {cta.label}
    </Button>
  );
}

/** Opens the trends of one platform, or of all, over the conversation. */
function TrendsSeeAllButton({ platform }: { platform: string }): ReactElement {
  const translate = useTranslations('agent.resultModal');
  const openResult = useOpenAgentResult();

  return (
    <Button
      onClick={() => openResult({ id: platform, kind: 'trends' })}
      size={ButtonSize.SM}
      variant={ButtonVariant.SECONDARY}
      withWrapper={false}
    >
      {translate('seeAll')}
    </Button>
  );
}

/**
 * T3/Codex density: default is a single inline status row (no card shell).
 * Expands to a bordered surface only when there are media previews or detail.
 */
export function AgentCompletionSummaryCard({
  action,
  onCopy,
  onRetry,
  onUiAction,
}: AgentCompletionSummaryCardProps): ReactElement {
  const outputVariants = (action.outputVariants ?? []).slice(0, 4);
  const trendsPlatform = extractTrendsPlatform(action.id);
  const pathname = usePathname();
  // See all opens brand topics. Keep a direct link for other sources.
  const target = action.primaryCta?.href;
  const filteredTrends =
    trendsPlatform &&
    target?.startsWith(`${APP_ROUTES.DISCOVERY.TRENDS}?`) &&
    (target === DISCOVERY_MARKET_TRENDS_HREF ||
      new URLSearchParams(target.split('?')[1]).get('source') === 'outliers')
      ? normalizeAgentAppHref(target, parseScopedAppPath(pathname))
      : undefined;
  const hasRichBody =
    outputVariants.length > 0 ||
    Boolean(action.summaryText?.trim()) ||
    (action.outcomeBullets?.length ?? 0) > 0 ||
    Boolean(action.secondaryCtas?.length);

  // Media previews and trends open by default; other text stays collapsed
  // (one-line row).
  const [isExpanded, setIsExpanded] = useState(
    outputVariants.length > 0 || trendsPlatform !== null,
  );
  const [feedbackState, setFeedbackState] = useState<
    'positive' | 'negative' | null
  >(null);

  const copyValue = useMemo(() => {
    const summary = action.summaryText?.trim() ?? '';
    const bullets = (action.outcomeBullets ?? []).map(
      (bullet) => `- ${bullet}`,
    );
    return [summary, ...bullets].filter(Boolean).join('\n');
  }, [action.outcomeBullets, action.summaryText]);

  const oneLiner =
    action.summaryText?.trim() ||
    action.outcomeBullets?.[0] ||
    action.description?.trim() ||
    '';

  const header = (
    <div className="flex min-w-0 items-center gap-2">
      <CircleCheck className="size-3.5 shrink-0 text-success" />
      <div className="min-w-0 flex-1 basis-32">
        <MetaLine
          as="div"
          isTruncated
          items={[
            <span
              className="text-sm font-medium text-foreground/90"
              key="title"
            >
              {action.title || 'Done'}
            </span>,
            !isExpanded && oneLiner ? oneLiner : null,
          ]}
        />
      </div>

      {trendsPlatform ? (
        <TrendsSeeAllButton platform={trendsPlatform} />
      ) : action.primaryCta ? (
        <CompletionActionButton
          cta={action.primaryCta}
          isPrimary
          size="compact"
          onUiAction={onUiAction}
        />
      ) : null}

      {hasRichBody ? (
        <AgentCardCollapseToggle
          isCollapsed={!isExpanded}
          labelCollapse="Collapse summary"
          labelExpand="Expand summary"
          onToggle={() => {
            setIsExpanded((open) => !open);
          }}
        />
      ) : null}
    </div>
  );

  // Collapsed / no-detail: borderless inline row (Codex density).
  if (!isExpanded) {
    return (
      <div
        className={AGENT_CONVERSATION_INLINE_ROW_CLASS}
        data-testid="agent-completion-summary"
      >
        {header}
      </div>
    );
  }

  return (
    <div
      className={cn(
        AGENT_CONVERSATION_SURFACE_CLASS,
        'mt-1.5 w-full min-w-0 max-w-full overflow-hidden text-left',
      )}
      data-testid="agent-completion-summary"
    >
      <div className="px-3 py-2">{header}</div>

      <div className="space-y-2.5 border-t border-border/50 px-3 pb-2.5 pt-2">
        {action.summaryText ? (
          <p className="text-sm leading-5 text-foreground/90">
            {action.summaryText}
          </p>
        ) : null}

        {action.outcomeBullets?.length ? (
          <ul className="space-y-1 text-sm text-foreground/80">
            {action.outcomeBullets.slice(0, 4).map((bullet) => (
              <li key={bullet} className="flex gap-2">
                <span className="mt-[0.4rem] size-1.5 shrink-0 rounded-full bg-primary/80" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>
        ) : null}

        {outputVariants.length > 0 ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {outputVariants.map((variant) => {
              const preview = renderOutputPreview(variant);
              if (!preview) {
                return (
                  <div
                    key={variant.id}
                    className="flex aspect-square items-center justify-center border border-dashed border-border/60 bg-background/60 text-muted-foreground"
                  >
                    {variant.kind === 'video' ? (
                      <Video className="size-5" />
                    ) : (
                      <Image className="size-5" />
                    )}
                  </div>
                );
              }

              return <div key={variant.id}>{preview}</div>;
            })}
          </div>
        ) : null}

        {filteredTrends && action.primaryCta ? (
          <CompletionActionButton
            cta={{ ...action.primaryCta, href: filteredTrends }}
            size="compact"
          />
        ) : null}

        {action.secondaryCtas?.length ? (
          <div className="flex flex-wrap gap-1.5">
            {keyListItems(action.secondaryCtas.slice(0, 3), (cta) =>
              JSON.stringify(cta),
            ).map(({ item: cta, key }) => (
              <CompletionActionButton
                key={key}
                cta={cta}
                size="compact"
                onUiAction={onUiAction}
              />
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-1 border-t border-border/50 pt-2 text-xs text-muted-foreground">
          <Button
            ariaLabel="Copy result summary"
            variant={ButtonVariant.GHOST}
            size={ButtonSize.XS}
            onClick={() => {
              if (!copyValue) {
                return;
              }
              void onCopy?.(copyValue);
            }}
          >
            <Clipboard className="mr-1 size-3.5" />
            Copy
          </Button>
          <Button
            ariaLabel="Retry result"
            variant={ButtonVariant.GHOST}
            size={ButtonSize.XS}
            onClick={() => {
              void onRetry?.();
            }}
          >
            Retry
          </Button>
          <Button
            variant={ButtonVariant.GHOST}
            ariaLabel="Mark result helpful"
            size={ButtonSize.XS}
            onClick={() => setFeedbackState('positive')}
          >
            <ThumbsUp className="mr-1 size-3.5" />
            Good
          </Button>
          <Button
            variant={ButtonVariant.GHOST}
            ariaLabel="Mark result not helpful"
            size={ButtonSize.XS}
            onClick={() => setFeedbackState('negative')}
          >
            <ThumbsDown className="mr-1 size-3.5" />
            Bad
          </Button>
          {feedbackState ? (
            <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground/80">
              {feedbackState === 'positive' ? (
                <CircleCheck className="size-3.5 text-success" />
              ) : (
                <Frown className="size-3.5 text-warning" />
              )}
              Thanks for the feedback.
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
