'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { isAdMultiplierVersionLive } from '@/features/ad-multiplier/ad-multiplier.util';
import { useAdMultiplierVersionActions } from '@/features/ad-multiplier/hooks/use-ad-multiplier-version-actions';
import type { AdMultiplierVersionActionsProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

/** Keep, retry or use the version on screen. Using one never posts it. */
export default function AdMultiplierVersionActions({
  asset,
  brandId,
  onCreatePost,
  run,
  version,
}: AdMultiplierVersionActionsProps) {
  const translate = useTranslations('pages.adMultiplier');
  const { href } = useOrgUrl();
  const { busyAction, error, keep, retry, retryCredits } =
    useAdMultiplierVersionActions(brandId, run, version);
  const isReady = version.state === 'ready';

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          isDisabled={!isReady || busyAction !== null}
          isLoading={busyAction === 'keep'}
          label={translate(version.isKept ? 'unkeep' : 'keep')}
          onClick={keep}
          variant={ButtonVariant.SECONDARY}
        />
        <Button
          isDisabled={isAdMultiplierVersionLive(version) || busyAction !== null}
          isLoading={busyAction === 'retry'}
          label={
            retryCredits > 0
              ? translate('retryFor', { credits: retryCredits })
              : translate('retry')
          }
          onClick={retry}
          variant={ButtonVariant.SECONDARY}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button isDisabled={!isReady || !asset} label={translate('use')} />
          </DropdownMenuTrigger>
          {asset ? (
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onCreatePost(asset)}>
                {translate('createPost')}
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link
                  href={href(createLibraryAssetRoute(asset.category, asset.id))}
                >
                  {translate('openInLibrary')}
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          ) : null}
        </DropdownMenu>
      </div>
      {error ? (
        <InlineMessage role="alert" tone="error">
          {error}
        </InlineMessage>
      ) : (
        <p className="text-xs text-muted-foreground">
          {translate('nothingPosted')}
        </p>
      )}
    </div>
  );
}
