'use client';

import { AppLibraryCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import {
  type LibraryElement,
  LibraryElementsService,
} from '@services/content/library-elements.service';
import {
  ThreadListRow,
  ThreadListSubtitle,
} from '@ui/lists/thread-list/ThreadList';
import { Button } from '@ui/primitives/button';
import { SHELL_PANEL_TOOLBAR_CLASS } from '@ui-constants/shell-chrome.constant';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import ReferenceDetails from '@/features/library/references/ReferenceDetails';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import SidePanelList from '../SidePanelList';

const REFERENCE_LIMIT = 30;

function ReferenceRows({
  onOpen,
  references,
}: {
  readonly onOpen: (id: string) => void;
  readonly references: readonly LibraryElement[];
}) {
  const translate = useTranslations('pages.library.references.elements');
  const covers = useIngredientsById(
    useMemo(
      () => references.flatMap((item) => item.coverIngredientId ?? []),
      [references],
    ),
  );

  return (
    <ul className="-mx-2 flex flex-col">
      {references.map((item) => (
        <ThreadListRow
          key={item.id}
          leading={
            <IngredientThumbnail
              alt=""
              className="size-10 rounded object-cover outline-media"
              ingredient={
                item.coverIngredientId
                  ? covers.get(item.coverIngredientId)
                  : undefined
              }
              size={40}
            />
          }
          onSelect={() => onOpen(item.id)}
          subtitle={
            <ThreadListSubtitle
              parts={[
                translate(`kinds.${item.kind}`),
                item.handle ? `@${item.handle}` : null,
              ]}
            />
          }
          title={item.label}
        />
      ))}
    </ul>
  );
}

/** The brand's characters, locations, styles and props; one opens in place. */
export default function ReferencesTab() {
  const translate = useTranslations('common.sidePanel');
  const { href } = useOrgUrl();
  const { brandId, organizationId } = useBrand();
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, isError, isPending, refetch } = useAuthedQuery<
    LibraryElementsService,
    IPaginatedResponse<LibraryElement>
  >({
    enabled: Boolean(brandId),
    queryFn: (service, signal) =>
      service.listPage({ limit: REFERENCE_LIMIT, page: 1 }, signal),
    queryKey: ['side-panel-references', organizationId, brandId],
    service: (token: string) => LibraryElementsService.getInstance(token),
  });
  const references = data?.items ?? [];
  const openReference = references.find(({ id }) => id === openId);

  if (openReference) {
    return (
      <>
        <div className={SHELL_PANEL_TOOLBAR_CLASS}>
          <Button
            icon={<ArrowLeft className="size-4" />}
            label={translate('backToReferences')}
            onClick={() => setOpenId(null)}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <AppLibraryCatalogBoundary>
            <ReferenceDetails
              characterId={
                openReference.kind === 'CHARACTER'
                  ? openReference.id
                  : undefined
              }
              coverIngredientId={openReference.coverIngredientId}
              description={openReference.description}
              handle={openReference.handle}
              label={openReference.label}
              referenceIngredientIds={openReference.referenceIngredientIds}
            />
          </AppLibraryCatalogBoundary>
        </div>
      </>
    );
  }

  return (
    <SidePanelList
      emptyTitle={translate('empty.references')}
      isEmpty={references.length === 0}
      isError={isError && references.length === 0}
      isLoading={isPending}
      onRetry={() => void refetch()}
      viewAll={{
        href: href(APP_ROUTES.LIBRARY.REFERENCES),
        label: translate('viewAll.references'),
      }}
    >
      <AppLibraryCatalogBoundary>
        <ReferenceRows onOpen={setOpenId} references={references} />
      </AppLibraryCatalogBoundary>
    </SidePanelList>
  );
}
