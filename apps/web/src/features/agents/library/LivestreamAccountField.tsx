'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
  Platform,
} from '@genfeedai/contracts';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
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
import { useTranslations } from 'next-intl';

export default function LivestreamAccountField({
  platform,
  value,
  onChange,
  allowManual = false,
}: {
  platform: Platform.YOUTUBE | Platform.TWITCH | Platform.RESTREAM;
  value: string;
  onChange: (value: string) => void;
  allowManual?: boolean;
}) {
  const {
    brandId,
    selectedBrand,
    credentialsLoading,
    credentialsError,
    isBrandScopeResolved,
    refreshBrands,
  } = useBrand();
  const t = useTranslations('common.connectionPicker');
  const bot = useTranslations('common.livestreamBot');
  const ready =
    isBrandScopeResolved && !!brandId && selectedBrand?.id === brandId;
  const accounts = ready
    ? (selectedBrand.credentials ?? []).filter(
        (account) =>
          account.brandId === brandId &&
          account.isConnected &&
          !account.isDeleted &&
          account.platform === platform,
      )
    : [];
  const selected = accounts.find((account) => account.id === value);
  const name = formatPlatformLabel(platform) ?? platform;
  const label = t('account', { platform: name });
  const empty =
    platform === Platform.RESTREAM
      ? bot('restreamAccount.autoDetect')
      : t('none');
  const loading = credentialsLoading || !isBrandScopeResolved;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`${platform}-account`}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger
          id={`${platform}-account`}
          aria-label={label}
          disabled={!ready || loading}
        >
          <SelectValue>
            {selected ? (
              <ConnectedAccount
                account={toConnectedAccount(selected)}
                size="xs"
              />
            ) : loading ? (
              t('loading')
            ) : value ? (
              t('saved')
            ) : (
              empty
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="">{empty}</SelectItem>
          {accounts.map((account) => (
            <SelectItem
              className="normal-case"
              key={account.id}
              value={account.id}
            >
              <ConnectedAccount
                account={toConnectedAccount(account)}
                size="xs"
              />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {credentialsError ? (
        <Button
          label={t('retry')}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          onClick={() => void refreshBrands()}
        />
      ) : !loading && !accounts.length ? (
        <InlineMessage tone="muted">
          {t('connect', { platform: name })}
        </InlineMessage>
      ) : null}
      {allowManual && ready ? (
        <Collapsible>
          <CollapsibleTrigger>{t('advanced')}</CollapsibleTrigger>
          <CollapsibleContent>
            <Input
              label={t('credential', { platform: name })}
              value={value}
              onChange={(event) => onChange(event.target.value)}
            />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}
