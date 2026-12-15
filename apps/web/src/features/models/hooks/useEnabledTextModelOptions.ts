import { ModelCategory } from '@genfeedai/contracts';
import { useMemo } from 'react';
import { resolveEnabledModelOptions } from '@/features/models/utils/resolve-enabled-model-options';
import { useWorkflowModelCatalog } from '@/features/workflows/hooks/useWorkflowModelCatalog';
import type { EnabledModelOption } from '@/props/settings/model-routing.props';

const TEXT_CATEGORIES = [ModelCategory.TEXT] as const;

/** The text models an organization can pick: labels to read, keys to save. */
export function useEnabledTextModelOptions(
  enabledModelIds: string[] | undefined,
): EnabledModelOption[] {
  const { models } = useWorkflowModelCatalog(TEXT_CATEGORIES);

  return useMemo(
    () =>
      resolveEnabledModelOptions(
        enabledModelIds ?? [],
        [...models],
        TEXT_CATEGORIES,
      ),
    [enabledModelIds, models],
  );
}
