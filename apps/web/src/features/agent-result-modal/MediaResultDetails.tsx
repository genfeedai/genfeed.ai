'use client';

import { AppAssetCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import {
  ContextSidebarHeaderOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonVariant } from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogHeaderClose,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import IngredientInspectorRail from '@/components/ingredients/inspector/IngredientInspectorRail';
import { useLibraryAsset } from '@/features/ingredients/hooks/use-library-asset/use-library-asset';
import { readRelationshipId } from '@/features/library-remix/library-remix-reference';

const EDITABLE_SELECTOR = 'input, textarea, [contenteditable="true"]';

/** Escape in a field leaves the field's edit, not the whole dialog. */
function keepOpenWhileEditing(event: KeyboardEvent): void {
  if (
    event.target instanceof Element &&
    event.target.closest(EDITABLE_SELECTOR)
  ) {
    event.preventDefault();
  }
}

function AssetLookupMessage({
  isUnavailable,
}: {
  isUnavailable: boolean;
}): ReactElement {
  const translate = useTranslations('pages.library.assetDeepLink');

  return (
    <div className="p-4">
      {isUnavailable ? (
        <Alert icon={false} variant="destructive">
          <AlertDescription>{translate('unavailable')}</AlertDescription>
        </Alert>
      ) : (
        <InlineMessage tone="muted">{translate('opening')}</InlineMessage>
      )}
    </div>
  );
}

/**
 * A generated image or video with everything the Library's inspector shows
 * about it, and a link to its place there.
 */
export default function MediaResultDetails({
  assetId,
  onClose,
}: {
  assetId: string;
  onClose: () => void;
}): ReactElement {
  const translate = useTranslations('agent.resultModal');
  const translateIcon = useTranslations('ui.iconLabels');
  const { href, orgHref } = useOrgUrl();
  const { brandId, isReady } = useBrand();
  const { error, ingredient, isInOrganization, isSafeId } = useLibraryAsset(
    assetId,
    { isEnabled: isReady },
  );
  const asset = ingredient && isInOrganization ? ingredient : null;
  const isUnavailable =
    !asset && (!isSafeId || ingredient !== undefined || error !== null);
  // A brand's Library shows only its own assets; the organization's shows all.
  const isOwnBrand =
    asset !== null &&
    (asset.brandId ?? readRelationshipId(asset.brand)) === brandId;

  return (
    <DialogContent
      aria-describedby={undefined}
      className="gap-0 overflow-hidden p-0"
      data-testid="agent-result-modal"
      onEscapeKeyDown={keepOpenWhileEditing}
      showCloseButton={false}
      size="lg"
    >
      <ContextSidebarProvider>
        <DialogHeader className="min-h-12 min-w-0 flex-row items-center gap-3 border-b border-border py-2 pl-5 pr-2">
          <DialogTitle className="min-w-0 flex-1 truncate text-left">
            {asset?.metadataLabel || translate('title')}
          </DialogTitle>
          {/* The inspector puts the asset's actions here. */}
          <ContextSidebarHeaderOutlet className="flex shrink-0 items-center gap-1 empty:hidden" />
          <DialogHeaderClose ariaLabel={translateIcon('close')} />
        </DialogHeader>
        <DialogBody>
          <AppAssetCatalogBoundary>
            {asset ? (
              <ErrorBoundary presentation="inline">
                <IngredientInspectorRail
                  ingredient={asset}
                  onDeleted={onClose}
                />
              </ErrorBoundary>
            ) : (
              <AssetLookupMessage isUnavailable={isUnavailable} />
            )}
          </AppAssetCatalogBoundary>
        </DialogBody>
        <DialogFooter className="flex-row justify-between border-t border-border px-5 py-3 sm:justify-between">
          {asset ? (
            <Button asChild variant={ButtonVariant.SECONDARY}>
              <Link
                href={(isOwnBrand ? href : orgHref)(
                  createLibraryAssetRoute(asset.category, asset.id),
                )}
              >
                {translate('openInLibrary')}
              </Link>
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={onClose}>{translate('done')}</Button>
        </DialogFooter>
      </ContextSidebarProvider>
    </DialogContent>
  );
}
