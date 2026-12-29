'use client';

import { usePostModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { useIngredientActions } from '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import CollectionGrid from '@ui/collection/CollectionGrid';
import RunResultCard from '@/features/workflows/components/run-detail/RunResultCard';
import type { RunResultGridProps } from '@/features/workflows/props/run-detail.props';

/** Every asset of a run: one fills the page, several share it. */
export default function RunResultGrid({
  ingredients,
  isLoadingMedia,
  outputs,
}: RunResultGridProps) {
  const { openPostBatchModal } = usePostModal();
  const { handlers, loadingStates } = useIngredientActions({
    onPublishIngredient: openPostBatchModal,
  });
  const cards = outputs.map((output) => (
    <RunResultCard
      ingredient={ingredients.get(output.id)}
      isDownloading={loadingStates.isDownloading}
      isLoading={isLoadingMedia}
      key={output.id}
      onDownload={(ingredient) => void handlers.handleDownload(ingredient)}
      onUseInPost={(ingredient) => void handlers.handlePublish(ingredient)}
      output={output}
    />
  ));

  return cards.length === 1 ? (
    cards[0]
  ) : (
    <CollectionGrid maxColumns={2}>{cards}</CollectionGrid>
  );
}
