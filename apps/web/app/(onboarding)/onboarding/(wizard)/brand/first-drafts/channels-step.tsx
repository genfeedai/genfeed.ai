'use client';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useTranslations } from 'next-intl';
import type { FirstDraftsChannelsProps } from '@/features/onboarding/props/first-drafts.props';
import AllChannelsDialog from './all-channels-dialog';
import ConnectPlatforms from './connect-platforms';
import StepHeader from './step-header';

export default function ChannelsStep({
  brandId,
  onConnectedChange,
}: FirstDraftsChannelsProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <StepHeader
        description={t('channels.description')}
        title={t('channels.title')}
      />
      <ConnectPlatforms
        brandId={brandId}
        onConnectedChange={onConnectedChange}
        returnTo={`${APP_ROUTES.ONBOARDING.BRAND}?step=channels`}
      />
      <div>
        <AllChannelsDialog />
      </div>
    </div>
  );
}
