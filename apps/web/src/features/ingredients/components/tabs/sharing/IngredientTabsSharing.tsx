'use client';

import { AssetScope } from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import { CopyButton } from '@ui/buttons/CopyButton';
import { ScopeSelector } from '@/components/assets/ScopeSelector';
import type { IngredientTabsSharingProps } from '@/props/content/ingredient.props';

export default function IngredientTabsSharing({
  ingredient,
  isUpdating = false,
  onUpdateSharing,
}: IngredientTabsSharingProps) {
  const { href } = useOrgUrl();
  const category = ingredient.category;

  // Only show share link button when ingredient is shared (not USER scope)
  const isShared = ingredient.scope && ingredient.scope !== AssetScope.USER;

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <p className="text-2xs font-semibold uppercase tracking-label text-muted-foreground">
          Access Control
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose who can access this asset and whether a public link should be
          exposed.
        </p>
      </div>

      <ScopeSelector
        value={ingredient.scope || AssetScope.USER}
        onChange={(scope) => onUpdateSharing?.('scope', scope)}
        isDisabled={isUpdating}
        showLabel={false}
        variant="panel"
      />

      {isShared && category && (
        <div className="mt-4">
          <CopyButton
            errorMessage="Failed to copy link"
            label="Copy Link"
            showLabel
            successMessage="Link copied to clipboard"
            value={() =>
              `${EnvironmentService.apps.app}${href(
                createLibraryAssetRoute(category, ingredient.id),
              )}`
            }
          />
        </div>
      )}
    </div>
  );
}
