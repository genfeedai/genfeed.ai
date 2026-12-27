'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { AdsCreateResultProps } from '@/features/ads/props/ads-create.props';

/** What Meta has now, and the one safe way on from there. */
export default function AdsCreateResult({
  isRetrying,
  onRetry,
  onStartOver,
  outcome,
  scope,
  total,
}: AdsCreateResultProps) {
  const translate = useTranslations('pages.adsManager.create.result');
  const { href } = useOrgUrl();
  const result = outcome.status === 'answered' ? outcome.result : undefined;
  const kind = result?.outcome ?? 'unknown';
  const count = result?.adIds.length ?? 0;
  const campaigns = new URLSearchParams({
    account: scope.adAccountId,
    credential: scope.credentialId,
    ...(result?.campaignId && { campaign: result.campaignId }),
  });

  return (
    <Alert variant={kind === 'complete' ? 'success' : 'warning'}>
      <AlertTitle>{translate(`${kind}.title`, { count, total })}</AlertTitle>
      <AlertDescription>
        {translate(`${kind}.description`, { count })}
      </AlertDescription>
      <AlertActions>
        {kind === 'partial' || kind === 'unknown' ? (
          <Button
            isDisabled={isRetrying}
            isLoading={isRetrying}
            label={translate('retry')}
            onClick={onRetry}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
          />
        ) : null}
        <Button asChild size={ButtonSize.SM} variant={ButtonVariant.SECONDARY}>
          <Link href={href(`${APP_ROUTES.ADS.CAMPAIGNS}?${campaigns}`)}>
            {translate('view')}
          </Link>
        </Button>
        {result ? (
          <Button
            asChild
            icon={<ExternalLink aria-hidden="true" className="size-3.5" />}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          >
            <a href={result.adsManagerUrl} rel="noreferrer" target="_blank">
              {translate('open')}
            </a>
          </Button>
        ) : null}
        {kind === 'complete' ? (
          <Button
            label={translate('another')}
            onClick={onStartOver}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
        ) : null}
      </AlertActions>
    </Alert>
  );
}
