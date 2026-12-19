'use client';

import {
  CardGap,
  CardPadding,
  formatEnumLabel,
  isTerminalWorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import type { RunSectionProps } from '@/features/workflows/props/run-inspector.props';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';

const ACTIVE_OUTPUTS_REFRESH_MS = 5_000;

/** The media a run made, each linked to its asset in the Library. */
export default function RunOutputs({ execution }: RunSectionProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const { href } = useOrgUrl();
  const isActive = !isTerminalWorkflowExecutionStatus(execution.status);
  const query = useAuthedQuery({
    queryFn: (service) => service.listExecutionOutputs(execution.id),
    // The status is part of the key, so a run that just ended reads the
    // media its last step saved.
    queryKey: ['workflow-execution', execution.id, 'outputs', execution.status],
    refetchInterval: isActive ? ACTIVE_OUTPUTS_REFRESH_MS : false,
    service: createWorkflowApiService,
  });
  const outputs = query.data;
  const ids = useMemo(
    () => (outputs ?? []).map((output) => output.id),
    [outputs],
  );
  const ingredients = useIngredientsById(ids);

  if (query.isError && !outputs) {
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

        return (
          <Link
            className="block h-full rounded-card focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            href={href(
              `${APP_ROUTES.LIBRARY.ASSETS}?asset=${encodeURIComponent(output.id)}`,
            )}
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
