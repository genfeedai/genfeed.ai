'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createLibraryBrowserRoute,
} from '@genfeedai/contracts/constants';
import { getIngredientDisplayLabel } from '@genfeedai/utils/media/ingredient-type.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientSidebar } from '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar';
import ReferenceSection, {
  REFERENCE_SECTION_ACTION_CLASS,
} from './ReferenceSection';
import { useCharacterAssets } from './use-character-assets';

const WHITESPACE = /\s+/;

const TILE_CLASS =
  'relative block aspect-[4/5] w-full overflow-hidden rounded-md bg-tertiary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

/** The assets themselves, not a link to them; one opens in Details. */
export default function MadeWithAssets({
  characterId,
  label,
}: {
  readonly characterId: string;
  readonly label: string;
}) {
  const translate = useTranslations('common.settings.characters.madeWith');
  const untitled = useTranslations('ui.assetLabel')('untitled');
  const { href } = useOrgUrl();
  const { openIngredientSidebar } = useIngredientSidebar();
  const { data, isError, isPending, refetch } = useCharacterAssets(characterId);
  const assets = data?.items ?? [];
  const firstName = label.trim().split(WHITESPACE)[0] ?? label;

  return (
    <ReferenceSection
      action={
        data && data.total > 0 ? (
          <Link
            className={REFERENCE_SECTION_ACTION_CLASS}
            href={href(
              createLibraryBrowserRoute(APP_ROUTES.LIBRARY.ASSETS, {
                characters: [characterId],
              }),
            )}
          >
            {translate('viewAll', { count: data.total })}
          </Link>
        ) : null
      }
      title={translate('title', { name: firstName })}
    >
      {isPending ? (
        <div
          aria-label={translate('loading')}
          className="grid grid-cols-3 gap-2"
          role="status"
        >
          <Skeleton className="aspect-[4/5] w-full" />
          <Skeleton className="aspect-[4/5] w-full" />
          <Skeleton className="aspect-[4/5] w-full" />
        </div>
      ) : isError ? (
        <div className="flex items-center gap-2" role="alert">
          <InlineMessage tone="error">{translate('loadFailed')}</InlineMessage>
          <Button
            label={translate('retry')}
            onClick={() => void refetch()}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        </div>
      ) : assets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{translate('empty')}</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2">
          {assets.map((asset) => (
            <li key={asset.id}>
              <Button
                ariaLabel={getIngredientDisplayLabel(asset) || untitled}
                className={TILE_CLASS}
                onClick={() => openIngredientSidebar(asset)}
                variant={ButtonVariant.UNSTYLED}
                withWrapper={false}
              >
                <IngredientThumbnail
                  alt=""
                  className="object-cover"
                  ingredient={asset}
                  sizes="160px"
                />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </ReferenceSection>
  );
}
