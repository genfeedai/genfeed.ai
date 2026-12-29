'use client';

import {
  CardGap,
  CardPadding,
  formatEnumLabel,
  isTerminalWorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useRunOutputs } from '@/features/workflows/hooks/use-run-outputs';
import type { RunSectionProps } from '@/features/workflows/props/run-inspector.props';

/** The media a run made, each linked to its asset in the Library. */
export default function RunOutputs({ execution }: RunSectionProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const { href } = useOrgUrl();
  const isActive = !isTerminalWorkflowExecutionStatus(execution.status);
  const { ingredients, isError, outputs } = useRunOutputs(execution);

  if (isError) {
    return (
      <InlineMessage tone="error">{translate('outputsFailed')}</InlineMessage>
    );
  }
  if (!outputs) {
    return <Skeleton className="h-32 w-full" />;
  }
  if (outputs.length === 0) {
    return (
      <p className="text-sm text-foreground/60">
        {translate(isActive ? 'noOutputsYet' : 'noOutputs')}
      </p>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-3">
      {outputs.map((output) => {
        const ingredient = ingredients.get(output.id);
        const name =
          ingredient?.metadataLabel || formatEnumLabel(output.category);

        if (output.isDeleted) {
          return (
            <Card key={output.id}>
              <p className="text-sm text-muted-foreground">
                {translate('outputDeleted')}
              </p>
            </Card>
          );
        }

        return (
          <Link
            className="block h-full rounded-card focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            href={href(createLibraryAssetRoute(output.category, output.id))}
            key={output.id}
          >
            <Card
              className="h-full overflow-hidden"
              gap={CardGap.NONE}
              isInteractive
              padding={CardPadding.NONE}
            >
              <div className="relative aspect-square bg-muted">
                <IngredientThumbnail
                  alt=""
                  ingredient={ingredient}
                  sizes="12rem"
                />
              </div>
              <p className="truncate p-3 text-sm font-medium">{name}</p>
            </Card>
          </Link>
        );
      })}
    </div>
  );
}
