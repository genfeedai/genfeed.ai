'use client';

import { MemberRole } from '@genfeedai/contracts';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Megaphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import AdsAccountChoice from '@/features/ads/AdsAccountChoice';
import AdsAccountGate from '@/features/ads/AdsAccountGate';
import AdsConnectionNotice from '@/features/ads/AdsConnectionNotice';
import AdsCreateForm from '@/features/ads/AdsCreateForm';
import {
  canEditAdsLogin,
  pickAdAccountToCreateIn,
} from '@/features/ads/ads-manager.helpers';
import { useAdsAccount } from '@/features/ads/use-ads-account';
import { useAdsAccountFacets } from '@/features/ads/use-ads-account-facets';
import { useAdDraftDefaults } from '@/features/ads/use-ads-create';
import { useAdsLocation } from '@/features/ads/use-ads-location';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

/** A new Meta ad from the brand's Library, always created paused. */
export default function AdsCreatePage() {
  const translate = useTranslations('pages.adsManager');
  const { choose, clear, location } = useAdsLocation();
  const selection = useAdsAccount(
    location,
    AdsPlatform.META,
    pickAdAccountToCreateIn,
  );
  const { account, accounts, login, scope } = selection;
  // The API refuses anyone else, so they are told before filling in a form.
  const role = useUserRole();
  const canManage = role === MemberRole.OWNER || role === MemberRole.ADMIN;
  const canCreate = Boolean(
    login && canManage && canEditAdsLogin(login, AdsPlatform.META),
  );
  const defaults = useAdDraftDefaults(canCreate ? scope : undefined);
  const [formNumber, setFormNumber] = useState(0);
  const facets = useAdsAccountFacets(selection, undefined, choose);

  function renderBody() {
    if (!login) return null;
    if (!canManage)
      return (
        <EmptyState
          description={translate('create.role.description')}
          icon={Megaphone}
          surface="card"
          title={translate('create.role.title')}
        />
      );
    if (!canCreate)
      return <AdsConnectionNotice credential={login} kind="editPermission" />;
    if (!account || !scope)
      return (
        <AdsAccountChoice
          accounts={accounts.data ?? []}
          onChoose={(id) => choose('account', id)}
        />
      );
    if (defaults.isError && !defaults.data)
      return (
        <EmptyState
          action={{
            label: translate('errors.retry'),
            onClick: () => void defaults.refetch(),
          }}
          description={getJsonApiErrorMessage(
            defaults.error,
            translate('create.unavailable.description'),
          )}
          icon={Megaphone}
          surface="card"
          title={translate('create.unavailable.title')}
        />
      );
    if (!defaults.data)
      return <InlineMessage tone="muted">{translate('loading')}</InlineMessage>;
    return (
      <>
        <InlineMessage tone="muted">
          {translate('create.intro', { account: account.name || account.id })}
        </InlineMessage>
        <AdsCreateForm
          account={account}
          defaults={defaults.data}
          isReloading={defaults.isFetching}
          key={`${scope.credentialId}:${scope.adAccountId}:${formNumber}`}
          onReload={() => void defaults.refetch()}
          onStartOver={() => setFormNumber((current) => current + 1)}
          scope={scope}
        />
      </>
    );
  }

  return (
    <Container
      icon={Megaphone}
      label={translate('create.title')}
      right={
        login &&
        facets.length > 0 && (
          <SubbarControls
            filters={<FilterMenu facets={facets} onClear={() => clear([])} />}
          />
        )
      }
      titleVisibility="sr-only"
    >
      <div className="space-y-4">
        <AdsAccountGate selection={selection}>{renderBody()}</AdsAccountGate>
      </div>
    </Container>
  );
}
