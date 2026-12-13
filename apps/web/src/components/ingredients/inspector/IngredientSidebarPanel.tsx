'use client';

import { useAssetSelection } from '@genfeedai/contexts/ui/asset-selection.context';
import { ContextSidebarPanel } from '@genfeedai/contexts/ui/context-sidebar-context';
import { createAdminIngredientRoute } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { writeSelectedIdParam } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';

// Mounted on every protected page, so the inspector (video player, lineage,
// quick actions) only loads once an ingredient is selected.
const IngredientInspectorRail = dynamic(
  () => import('@/components/ingredients/inspector/IngredientInspectorRail'),
  { ssr: false },
);

const ADMIN_ROUTE_PREFIX = '/admin';
// Only these routes mount an asset list that answers a lightbox request.
const LIGHTBOX_ROUTE_PATTERN =
  /\/library(?:\/|$)|^\/admin\/content\/ingredients/;

/**
 * The selected ingredient in the shell's right context sidebar. Mounted once
 * inside the protected frame: every surface that shows an ingredient (the
 * Library, post rows, activity rows, the admin lists) selects it into the
 * shared asset selection and this panel renders it, so there is no per-page
 * overlay.
 */
export default function IngredientSidebarPanel() {
  const translate = useTranslations('pages.library.inspector');
  const pathname = usePathname() ?? '';
  const { requestLightbox, selectedIngredient, setSelectedAsset } =
    useAssetSelection();

  // A selection belongs to the page it was made on; it must not follow the
  // user to another route.
  const previousPathnameRef = useRef(pathname);
  // use-effect-audit: ignore clears the shared selection store when the router path changes
  useEffect(() => {
    if (previousPathnameRef.current === pathname) {
      return;
    }

    previousPathnameRef.current = pathname;
    setSelectedAsset(null);
  }, [pathname, setSelectedAsset]);

  const detailHref =
    selectedIngredient && pathname.startsWith(ADMIN_ROUTE_PREFIX)
      ? createAdminIngredientRoute(
          selectedIngredient.category,
          selectedIngredient.id,
        )
      : undefined;
  const canOpenPreview = LIGHTBOX_ROUTE_PATTERN.test(pathname);

  const closePanel = () => {
    setSelectedAsset(null);
    writeSelectedIdParam(null);
  };

  // A delete resolves after its click: by then the user may have selected
  // another asset, which must stay open.
  const selectedIdRef = useRef(selectedIngredient?.id);
  // use-effect-audit: ignore mirrors the committed selection for async delete callbacks
  useEffect(() => {
    selectedIdRef.current = selectedIngredient?.id;
  }, [selectedIngredient?.id]);
  const handleDeleted = (deleted: IIngredient) => {
    if (selectedIdRef.current === deleted.id) {
      closePanel();
    }
  };

  return (
    <ContextSidebarPanel
      onClose={closePanel}
      selection={
        selectedIngredient
          ? {
              id: selectedIngredient.id,
              kind: 'ingredient',
              // Only a click or checkbox toggles the selection.
              origin: 'user',
              title: selectedIngredient.metadataLabel || translate('untitled'),
            }
          : null
      }
    >
      {selectedIngredient ? (
        <IngredientInspectorRail
          detailHref={detailHref}
          ingredient={selectedIngredient}
          onDeleted={handleDeleted}
          onOpenPreview={
            canOpenPreview
              ? () => requestLightbox(selectedIngredient)
              : undefined
          }
        />
      ) : null}
    </ContextSidebarPanel>
  );
}
