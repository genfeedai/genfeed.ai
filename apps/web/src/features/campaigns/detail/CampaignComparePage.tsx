'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Flag } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCampaign } from '@/features/campaigns/hooks/use-campaign';
import { useCampaignPerformance } from '@/features/campaigns/hooks/use-campaign-performance';

function CampaignCompareColumn({ campaignId }: { campaignId: string }) {
  const translate = useTranslations('pages.publishing.campaigns');
  const { campaign, isLoading } = useCampaign(campaignId);
  const { isLoading: isPerformanceLoading, performance } =
    useCampaignPerformance(campaignId);

  if (isLoading || isPerformanceLoading || !campaign) {
    return <Loading isFullSize={false} />;
  }

  return (
    <Card label={campaign.name}>
      <dl className="grid gap-2 text-sm">
        <div>
          <dt className="text-foreground/50">
            {translate('compareObjective')}
          </dt>
          <dd>{campaign.objective || '—'}</dd>
        </div>
        <div>
          <dt className="text-foreground/50">{translate('compareViews')}</dt>
          <dd>{performance?.organic.views.value ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-foreground/50">
            {translate('compareEngagements')}
          </dt>
          <dd>{performance?.organic.engagements.value ?? '—'}</dd>
        </div>
      </dl>
    </Card>
  );
}

export default function CampaignComparePage() {
  const translate = useTranslations('pages.publishing.campaigns');
  const { href } = useOrgUrl();
  const searchParams = useSearchParams();
  const ids = (searchParams.get('ids') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 4);

  if (ids.length < 2) {
    return (
      <EmptyState
        actions={
          <Button asChild variant={ButtonVariant.SECONDARY}>
            <Link href={href(APP_ROUTES.PUBLISHING.CAMPAIGNS)}>
              {translate('backToCampaigns')}
            </Link>
          </Button>
        }
        icon={Flag}
        title={translate('compareNeedTwo')}
      />
    );
  }

  return (
    <div className="grid gap-4 p-5 sm:grid-cols-2">
      <p className="sm:col-span-2 text-sm text-foreground/70">
        {translate('compareDisclaimer')}
      </p>
      {ids.map((id) => (
        <CampaignCompareColumn campaignId={id} key={id} />
      ))}
    </div>
  );
}
