'use client';

import { useAssetSelection } from '@genfeedai/contexts/ui/asset-selection.context';
import { ContextSidebarPanel } from '@genfeedai/contexts/ui/context-sidebar-context';
import {
  APP_ROUTES,
  createAdminIngredientRoute,
} from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import {
  readSelectedIdParam,
  writeSelectedIdParam,
} from '@hooks/ui/use-selected-id-param/use-selected-id-param';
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

const ADMIN_ROUTE_PREFIX = APP_ROUTES.ADMIN.ROOT;
// Only these routes mount an asset list that answers a lightbox request.
const LIGHTBOX_ROUTE_PATTERN =
  /\/library(?:\/|$)|^\/admin\/content\/ingredients/;

/** The admin, or the organization and brand segments of the address. */
function readPanelScope(pathname: string): string {
  return pathname.startsWith(ADMIN_ROUTE_PREFIX)
    ? ADMIN_ROUTE_PREFIX
    : pathname.split('/').slice(1, 3).join('/');
}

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
  const {
    deselectAsset,
    requestLightbox,
    selectedIngredient,
    setSelectedAsset,
  } = useAssetSelection();

  // The asset stays selected between the pages of one brand, and never follows
  // the user to another brand, organization or the admin.
  const scope = readPanelScope(pathname);
  const previousScopeRef = useRef(scope);
  // use-effect-audit: ignore clears the shared selection store when the brand in the address changes
  useEffect(() => {
    if (previousScopeRef.current === scope) {
      return;
    }

    previousScopeRef.current = scope;
    setSelectedAsset(null);
  }, [scope, setSelectedAsset]);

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
  const handleDeleted = (deleted: IIngredient) => {
    deselectAsset(deleted.id);
    if (readSelectedIdParam() === deleted.id) {
      writeSelectedIdParam(null);
    }
  };

  return (
    <ContextSidebarPanel
      onClose={closePanel}
      // A reload must not open what the user just hid.
      onHide={() => writeSelectedIdParam(null)}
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
