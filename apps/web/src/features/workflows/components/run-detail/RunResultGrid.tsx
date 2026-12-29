'use client';

import { usePostModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { useIngredientActions } from '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import CollectionGrid from '@ui/collection/CollectionGrid';
import RunResultCard from '@/features/workflows/components/run-detail/RunResultCard';
import type { RunResultGridProps } from '@/features/workflows/props/run-detail.props';

/**
 * Every asset of a run, final one first. A result its last step made alone
 * fills the page, with what led to it below; versions of one step share it.
 */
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

  const stepOf = (index: number) => outputs[index]?.nodeIds.join();
  const hasVersions = outputs.some(
    (_, index) => index > 0 && stepOf(index) === stepOf(0),
  );
  const lead = hasVersions ? [] : cards.slice(0, 1);
  const shared = cards.slice(lead.length);

  return (
    <>
      {lead}
      {shared.length > 0 ? (
        // A deleted result is a short note, so it must not stretch to the
        // height of the picture beside it.
        <CollectionGrid className="items-start" maxColumns={2}>
          {shared}
        </CollectionGrid>
      ) : null}
    </>
  );
}
