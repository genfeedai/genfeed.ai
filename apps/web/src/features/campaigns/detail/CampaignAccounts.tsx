'use client';

import { ButtonVariant, CardEmptySize } from '@genfeedai/contracts';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import Card from '@ui/card/Card';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCampaignAccounts } from '@/features/campaigns/hooks/use-campaign-accounts';
import type { CampaignAccountsProps } from '@/features/campaigns/props/campaign-setup.props';

export default function CampaignAccounts({ brandId }: CampaignAccountsProps) {
  const t = useTranslations('pages.publishing.campaigns');
  const settingsModalHref = useSettingsModalHref();
  const { accounts, eligibleAccounts, isPending, isError, refetch } =
    useCampaignAccounts(brandId);
  return (
    <Card label={t('accounts.title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {t('accounts.description')}
        </p>
        {isPending ? (
          <InlineMessage tone="muted">{t('accounts.loading')}</InlineMessage>
        ) : isError ? (
          <div role="alert">
            <EmptyState
              size={CardEmptySize.SM}
              title={t('accounts.failed')}
              action={{
                label: t('accounts.retry'),
                onClick: () => void refetch(),
              }}
            />
          </div>
        ) : accounts.length ? (
          <ul className="flex flex-col gap-2">
            {accounts.map((account) => (
              <li
                key={account.id}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <ConnectedAccount
                  account={toConnectedAccount(account)}
                  size="sm"
                />
                <span className="text-muted-foreground">
                  {t(
                    eligibleAccounts.some((item) => item.id === account.id)
                      ? 'accounts.available'
                      : 'accounts.unsupported',
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">{t('accounts.empty')}</p>
        )}
        <Button asChild variant={ButtonVariant.SECONDARY}>
          <Link href={settingsModalHref('brand/accounts')}>
            {t('accounts.manage')}
          </Link>
        </Button>
      </div>
    </Card>
  );
}
