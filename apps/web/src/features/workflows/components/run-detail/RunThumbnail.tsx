import { IngredientCategory } from '@genfeedai/contracts';
import { AudioLines, FileText, Workflow } from 'lucide-react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import type { RunThumbnailProps } from '@/features/workflows/props/run-detail.props';
import { getStepText } from '@/features/workflows/utils/run-content';

/** What a run made, small enough for a list row; an icon when no picture can say it. */
export default function RunThumbnail({
  execution,
  ingredient,
}: RunThumbnailProps) {
  const category = execution.outputPreview?.category;
  const isPicture =
    category === IngredientCategory.IMAGE ||
    category === IngredientCategory.VIDEO;
  const Icon =
    category && category !== IngredientCategory.DOCUMENT
      ? AudioLines
      : category ||
          (execution.nodeResults ?? []).some((step) => getStepText(step))
        ? FileText
        : Workflow;

  return (
    // Not positioned itself: a positioned box in a linked row would cover the
    // row's link.
    <div
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground"
    >
      {isPicture ? (
        <IngredientThumbnail
          alt=""
          className="size-10 object-cover"
          ingredient={ingredient}
          size={40}
        />
      ) : (
        <Icon className="size-4" />
      )}
    </div>
  );
}
