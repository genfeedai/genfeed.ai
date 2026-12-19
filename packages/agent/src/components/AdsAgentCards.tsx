import { useWorkflowCanvasHref } from '@genfeedai/agent/hooks/use-workflow-canvas-href';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import {
  CardGap,
  CardPadding,
  CardTone,
  CardVariant,
  ComponentSize,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { ChartColumn, ExternalLink, Megaphone, Rocket } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement } from 'react';

type AdsCardType =
  | 'ad_detail_summary_card'
  | 'ads_search_results_card'
  | 'campaign_launch_prep_card';

interface AgentCardProps<TType extends AdsCardType = AdsCardType> {
  action: AgentUiActionOf<TType>;
}

function CardCtas({ action }: AgentCardProps): ReactElement | null {
  const toCanvasHref = useWorkflowCanvasHref();
  if (!action.ctas || action.ctas.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {action.ctas.map((cta) =>
        cta.href ? (
          <Link
            key={`${action.id}-cta-${cta.label}`}
            href={toCanvasHref(cta.href)}
            className="inline-flex items-center gap-1.5 border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
          >
            {cta.label}
            <ExternalLink className="size-3.5" />
          </Link>
        ) : null,
      )}
    </div>
  );
}

export function AdsSearchResultsCard({
  action,
}: AgentCardProps<'ads_search_results_card'>): ReactElement {
  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Megaphone className="size-5 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">
          {action.title || 'Ads search results'}
        </h3>
      </div>
      {action.description ? (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      ) : null}
      <div className="space-y-2">
        {action.items?.map((item) => (
          <Card
            gap={CardGap.NONE}
            key={item.id}
            padding={CardPadding.SM}
            variant={CardVariant.INSET}
          >
            <div className="text-sm font-medium text-foreground">
              {item.title}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {[item.platform, item.type].filter(Boolean).join(' / ')}
            </div>
          </Card>
        ))}
      </div>
      <CardCtas action={action} />
    </Card>
  );
}

export function AdDetailSummaryCard({
  action,
}: AgentCardProps<'ad_detail_summary_card'>): ReactElement {
  const data = action.data ?? {};

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <ChartColumn className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">
          {action.title || 'Ad detail summary'}
        </h3>
      </div>
      {action.description ? (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      ) : null}
      <Card
        gap={CardGap.SM}
        padding={CardPadding.SM}
        variant={CardVariant.INSET}
      >
        <div className="text-sm text-foreground">
          {(data.headline as string | undefined) || 'Selected ad'}
        </div>
        {typeof data.explanation === 'string' ? (
          <p className="text-xs text-muted-foreground">{data.explanation}</p>
        ) : null}
      </Card>
      <CardCtas action={action} />
    </Card>
  );
}

export function CampaignLaunchPrepCard({
  action,
}: AgentCardProps): ReactElement {
  const data = action.data ?? {};

  return (
    <Card
      className="my-2"
      gap={CardGap.NONE}
      tone={CardTone.WARNING}
      variant={CardVariant.BORDERED}
    >
      <div className="mb-3 flex items-center gap-2">
        <Rocket className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">
          {action.title || 'Campaign launch prep'}
        </h3>
      </div>
      {action.description ? (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      ) : null}
      <Card
        gap={CardGap.SM}
        padding={CardPadding.SM}
        variant={CardVariant.INSET}
      >
        {typeof data.platform === 'string' ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            Platform:{' '}
            <PlatformBadge platform={data.platform} size={ComponentSize.SM} />
          </div>
        ) : null}
        {typeof data.channel === 'string' ? (
          <div className="text-xs text-muted-foreground">
            Channel: {data.channel}
          </div>
        ) : null}
        <div className="text-xs text-muted-foreground">
          Review required before any publish action.
        </div>
      </Card>
      <CardCtas action={action} />
    </Card>
  );
}
