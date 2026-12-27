'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { adsPlatformValues } from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { CampaignsService } from '@services/content/campaigns.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import Card from '@ui/card/Card';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import {
  getAdsConnections,
  getCredentialAdsPlatform,
} from '@/features/ads/ads-manager.helpers';
import { useAdAccounts } from '@/features/ads/use-ads-manager-data';
import { useCampaign } from '@/features/campaigns/hooks/use-campaign';
import { useCampaignActivations } from '@/features/campaigns/hooks/use-campaign-activations';

export default function CampaignDetailAds({
  campaignId,
}: {
  campaignId: string;
}) {
  const translate = useTranslations('pages.publishing.campaigns');
  const { activations, isLoading, refetch } =
    useCampaignActivations(campaignId);
  const { openConfirm } = useConfirmModal();
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const getService = useAuthedService((token: string) =>
    CampaignsService.getInstance(token),
  );
  const t = useTranslations('common.connectionPicker');
  const { campaign } = useCampaign(campaignId);
  const {
    brands,
    credentialsLoading,
    credentialsError,
    isBrandScopeResolved,
    refreshBrands,
  } = useBrand();
  const brand =
    isBrandScopeResolved && campaign?.brandId
      ? brands.find((item) => item.id === campaign.brandId)
      : undefined;
  const logins = getAdsConnections(brand?.credentials ?? []).filter(
    (login) => login.isConnected && login.brandId === brand?.id,
  );
  const [manual, setManual] = useState(false);
  const [manualPlatform, setManualPlatform] = useState('meta');
  const [credentialId, setCredentialId] = useState('');
  const [adAccountId, setAdAccountId] = useState('');
  const [isMutating, setIsMutating] = useState(false);

  const login = logins.find((item) => item.id === credentialId);
  useResetOnChange([campaignId, brand?.id], () => {
    setManual(false);
    setCredentialId('');
    setAdAccountId('');
    setManualPlatform('meta');
  });
  const selectedLogin = manual ? undefined : login;
  const selectedPlatform =
    selectedLogin && getCredentialAdsPlatform(selectedLogin);
  const accounts = useAdAccounts(selectedLogin, selectedPlatform);
  const platform = manual ? manualPlatform : selectedPlatform;
  const account = accounts.data?.find((item) => item.id === adAccountId);
  const ready =
    isBrandScopeResolved &&
    !credentialsLoading &&
    !!brand &&
    !!platform &&
    !!credentialId &&
    !!adAccountId &&
    (manual || !!account);
  function handlePrepare(): void {
    if (!ready || !platform) return;
    openConfirm({
      cancelLabel: translate('cancel'),
      confirmLabel: translate('prepareActivation'),
      label: translate('prepareActivationTitle'),
      message: translate('prepareActivationMessage'),
      onConfirm: async () => {
        setIsMutating(true);
        try {
          const service = await getService();
          await service.prepareActivation(campaignId, {
            adAccountId,
            credentialId,
            platform,
          });
          notificationsService.success(translate('activationPrepared'));
          await refetch();
        } catch (error) {
          logger.error('Failed to prepare campaign activation', error);
          notificationsService.error(translate('activationFailed'));
        } finally {
          setIsMutating(false);
        }
      },
    });
  }

  if (isLoading) {
    return <Loading />;
  }

  return (
    <div className="grid gap-6 p-5 sm:p-6">
      <p className="text-sm text-foreground/70">{translate('adsDisclaimer')}</p>
      <Card label={translate('prepareActivation')}>
        <div className="grid gap-3">
          {credentialsError ? (
            <Button label={t('retry')} onClick={() => void refreshBrands()} />
          ) : credentialsLoading || !isBrandScopeResolved ? (
            <InlineMessage tone="muted">{t('loading')}</InlineMessage>
          ) : !logins.length ? (
            <InlineMessage tone="muted">{t('noLogin')}</InlineMessage>
          ) : null}
          {!manual && logins.length > 0 ? (
            <>
              <Label htmlFor="activation-credential">{t('login')}</Label>
              <Select
                value={login?.id ?? ''}
                onValueChange={(id) => {
                  setCredentialId(id);
                  setAdAccountId('');
                }}
              >
                <SelectTrigger
                  id="activation-credential"
                  aria-label={t('login')}
                >
                  <SelectValue placeholder={t('login')}>
                    {login ? (
                      <ConnectedAccount
                        size="xs"
                        account={toConnectedAccount(login)}
                      />
                    ) : undefined}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {logins.map((item) => (
                    <SelectItem
                      className="normal-case"
                      key={item.id}
                      value={item.id}
                    >
                      <ConnectedAccount
                        size="xs"
                        account={toConnectedAccount(item)}
                      />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {login &&
                (accounts.isError ? (
                  <Button
                    label={t('retry')}
                    onClick={() => void accounts.refetch()}
                  />
                ) : accounts.isLoading ? (
                  <InlineMessage tone="muted">{t('loading')}</InlineMessage>
                ) : !accounts.data?.length ? (
                  <InlineMessage tone="muted">{t('noAccounts')}</InlineMessage>
                ) : (
                  <>
                    <Label htmlFor="activation-account">{t('adAccount')}</Label>
                    <Select
                      value={account?.id ?? ''}
                      onValueChange={setAdAccountId}
                    >
                      <SelectTrigger
                        id="activation-account"
                        aria-label={t('adAccount')}
                      >
                        <SelectValue placeholder={t('adAccount')} />
                      </SelectTrigger>
                      <SelectContent>
                        {accounts.data.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.name || item.id}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </>
                ))}
            </>
          ) : null}
          {brand && isBrandScopeResolved ? (
            <Collapsible
              open={manual}
              onOpenChange={(open) => {
                setManual(open);
                setCredentialId('');
                setAdAccountId('');
              }}
            >
              <CollapsibleTrigger>{t('advanced')}</CollapsibleTrigger>
              <CollapsibleContent>
                <div className="grid gap-3">
                  <Label htmlFor="activation-platform">
                    {translate('adsPlatform')}
                  </Label>
                  <Select
                    value={manualPlatform}
                    onValueChange={setManualPlatform}
                  >
                    <SelectTrigger
                      id="activation-platform"
                      aria-label={translate('adsPlatform')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {adsPlatformValues.map((value) => (
                        <SelectItem value={value} key={value}>
                          {value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    label={translate('adsCredential')}
                    value={credentialId}
                    onChange={(event) => setCredentialId(event.target.value)}
                  />
                  <Input
                    label={translate('adsAccount')}
                    value={adAccountId}
                    onChange={(event) => setAdAccountId(event.target.value)}
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>
          ) : null}
          <Button
            isDisabled={isMutating || !ready}
            label={translate('prepareActivation')}
            onClick={handlePrepare}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        </div>
      </Card>
      <Card label={translate('activations')}>
        {activations.length === 0 ? (
          <p className="text-sm text-foreground/70">
            {translate('emptyActivations')}
          </p>
        ) : (
          <ul className="grid gap-3 text-sm">
            {activations.map((activation) => (
              <li key={activation.id} className="flex items-center gap-2">
                <MetaLine
                  isInline
                  items={[
                    <>
                      <PlatformBadge
                        platform={activation.platform}
                        size={ComponentSize.SM}
                      />
                      {activation.status}
                    </>,
                    activation.externalCampaignId
                      ? activation.externalCampaignId
                      : null,
                  ]}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
