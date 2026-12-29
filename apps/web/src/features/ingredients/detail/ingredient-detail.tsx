'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { ComponentSize } from '@genfeedai/contracts';
import Container from '@ui/layout/container/Container';
import Loading from '@ui/loading/default/Loading';
import { useTranslations } from 'next-intl';
import type { IngredientDetailProps } from '@/props/content/ingredient.props';
import IngredientDetailBody from './ingredient-detail-body';
import IngredientDetailCacheAlert from './ingredient-detail-cache-alert';
import IngredientDetailNotFound from './ingredient-detail-not-found';
import { useIngredientDetail } from './use-ingredient-detail';

export default function IngredientDetail({ type, id }: IngredientDetailProps) {
  const {
    credentials,
    isLoading,
    ingredient,
    childIngredients,
    cachedLabel,
    isUsingCache,
    isTrimModalOpen,
    isUpdating,
    handlers,
    loadingStates,
    findIngredient,
    handleShareVideo,
    handleTrimVideo,
    handleTrimConfirm,
    handleTrimClose,
    handleUpdateSharing,
    handleUpdateMetadata,
  } = useIngredientDetail({ type, id });
  useRegisterBreadcrumbLeaf(id, ingredient?.metadataLabel);

  const translate = useTranslations('pages.adminTitles');

  if (!isLoading && !ingredient) {
    return <IngredientDetailNotFound type={type} />;
  }

  return (
    <Container label={ingredient?.metadataLabel || translate('asset')}>
      {isUsingCache && ingredient && (
        <IngredientDetailCacheAlert
          cachedLabel={cachedLabel}
          onRetry={findIngredient}
        />
      )}

      {ingredient ? (
        <IngredientDetailBody
          ingredient={ingredient}
          childIngredients={childIngredients}
          credentials={credentials}
          isTrimModalOpen={isTrimModalOpen}
          isUpdating={isUpdating}
          handlers={handlers}
          loadingStates={loadingStates}
          onReload={findIngredient}
          onShareVideo={handleShareVideo}
          onTrimVideo={handleTrimVideo}
          onUpdateSharing={handleUpdateSharing}
          onUpdateMetadata={handleUpdateMetadata}
          onTrimConfirm={handleTrimConfirm}
          onTrimClose={handleTrimClose}
        />
      ) : (
        <Loading
          ariaLabel="Loading ingredient"
          className="min-h-[60vh]"
          data-testid="ingredient-detail-skeleton"
          layout="block"
          size={ComponentSize.MD}
          tone="current"
        />
      )}
    </Container>
  );
}
