import { ModelCategory } from '@genfeedai/contracts';
import { canWriteText } from '@genfeedai/contracts/constants';
import { useCallback, useMemo } from 'react';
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

/**
 * What a writing-model setting shows as picked. A saved model that reads images
 * runs as unset, so it shows as unset too.
 */
export function useWritingModelValue(): (savedKey: string) => string {
  const { models } = useWorkflowModelCatalog(TEXT_CATEGORIES);

  return useCallback(
    (savedKey: string) =>
      models.some((model) => model.key === savedKey && !canWriteText(model))
        ? ''
        : savedKey,
    [models],
  );
}
