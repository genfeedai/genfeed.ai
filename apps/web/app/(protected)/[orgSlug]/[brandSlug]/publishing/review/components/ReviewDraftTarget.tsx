import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import { useSettingsModalHref } from '@hooks/navigation/use-settings-href/use-settings-href';
import AccountPicker from '@ui/display/connected-account/AccountPicker';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReviewDraftTargetProps } from '@/props/publishing/review-queue.props';
import { formatPickedAccounts } from './review-plan.helpers';

/** Says which accounts the post goes to, and picks them. */
export default function ReviewDraftTarget({
  canChange,
  isDisabled,
  onPick,
  plan,
}: ReviewDraftTargetProps) {
  const translate = useTranslations('pages.publishing.review.target');
  const settingsHref = useSettingsModalHref();
  const { accounts, network, picked } = plan;
  const networkLabel = network ? formatPlatformLabel(network) : null;
  // The draft names a network the brand has no account on yet.
  const isNetworkMissing = !accounts.some(
    (account) => account.platform === network,
  );
  const connectLabel =
    canChange && picked.length === 0 && isNetworkMissing
      ? networkLabel
        ? translate('connect', { network: networkLabel })
        : accounts.length === 0
          ? translate('connectAny')
          : null
      : null;

  if (!canChange && picked.length === 0) return null;

  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-2">
      <InlineMessage role="none" tone={picked.length > 0 ? 'muted' : 'warning'}>
        {picked.length > 0
          ? translate('goesTo', { accounts: formatPickedAccounts(picked) })
          : connectLabel && networkLabel
            ? translate('notConnected', { network: networkLabel })
            : translate('chooseAccount')}
      </InlineMessage>
      {canChange ? (
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {connectLabel ? (
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <NextLink href={settingsHref('brand/accounts')}>
                {connectLabel}
              </NextLink>
            </Button>
          ) : null}
          {accounts.length > 0 ? (
            <AccountPicker
              ariaLabel={translate('accounts')}
              isDisabled={isDisabled}
              items={accounts.map((account) => ({
                ...toConnectedAccount(account),
                id: account.id,
              }))}
              onValueChange={onPick}
              size="sm"
              type="multiple"
              value={picked.map((account) => account.id)}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
