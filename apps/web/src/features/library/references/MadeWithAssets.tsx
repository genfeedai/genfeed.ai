'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createLibraryBrowserRoute,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import IngredientsMediaGrid, {
  IngredientsMediaGridSkeleton,
  SIDE_PANEL_COLUMN_WIDTH,
} from '@/components/ingredients/list/media-grid/IngredientsMediaGrid';
import { useIngredientSidebar } from '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar';
import ReferenceSection from './ReferenceSection';
import { useCharacterAssets } from './use-character-assets';

const WHITESPACE = /\s+/;

/** The assets themselves, not a link to them; one opens in Details. */
export default function MadeWithAssets({
  characterId,
  label,
}: {
  readonly characterId: string;
  readonly label: string;
}) {
  const translate = useTranslations('common.settings.characters.madeWith');
  const { href } = useOrgUrl();
  const { openIngredientSidebar } = useIngredientSidebar();
  const { data, isError, isPending, refetch } = useCharacterAssets(characterId);
  const assets = data?.items ?? [];
  const firstName = label.trim().split(WHITESPACE)[0] ?? label;
  const title = translate('title', { name: firstName });

  return (
    <ReferenceSection
      action={
        data && data.total > 0 ? (
          <Button
            asChild
            size={ButtonSize.INLINE}
            variant={ButtonVariant.LINK}
            withWrapper={false}
          >
            <Link
              href={href(
                createLibraryBrowserRoute(APP_ROUTES.LIBRARY.ASSETS, {
                  characters: [characterId],
                }),
              )}
            >
              {translate('viewAll', { count: data.total })}
            </Link>
          </Button>
        ) : null
      }
      title={title}
    >
      {isPending ? (
        <div aria-label={translate('loading')} role="status">
          <IngredientsMediaGridSkeleton
            count={4}
            minColumnWidth={SIDE_PANEL_COLUMN_WIDTH}
          />
        </div>
      ) : isError ? (
        <div className="flex items-center gap-2">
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
        <IngredientsMediaGrid
          isLoading={false}
          isTimeGroupingEnabled={false}
          items={assets}
          minColumnWidth={SIDE_PANEL_COLUMN_WIDTH}
          onClickIngredient={openIngredientSidebar}
        />
      )}
    </ReferenceSection>
  );
}
