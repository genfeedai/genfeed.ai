import { Model } from '@genfeedai/client/models';
import { ModelLifecycle } from '@genfeedai/contracts';
import {
  getSystemModelPins,
  getSystemModelStatus,
  SYSTEM_PINNED_MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { AdminSystemUseFilter } from '@/features/models/props/models.props';
import { SYSTEM_USE_NONE } from '@/features/models/props/models.props';

const UNREGISTERED_ID_PREFIX = 'unregistered:';

/** A pinned model the registry has no row for: shown read-only, never edited. */
export function isUnregisteredModel(model: IModel): boolean {
  return model.id.startsWith(UNREGISTERED_ID_PREFIX);
}

/**
 * Rows for models the system pins that the registry does not hold, so a pin on
 * a model that is missing from the catalog still shows up in the list.
 */
export function buildUnregisteredPinnedModels(
  registryKeys: ReadonlySet<string>,
): IModel[] {
  return SYSTEM_PINNED_MODEL_KEYS.filter((key) => !registryKeys.has(key)).map(
    (key) => {
      const pin = getSystemModelPins(key)[0];
      return new Model({
        id: `${UNREGISTERED_ID_PREFIX}${key}`,
        isActive: false,
        isDefault: false,
        key,
        label: pin.modelLabel,
        lifecycle: ModelLifecycle.AVAILABLE,
        ...(pin.provider ? { provider: pin.provider } : {}),
      });
    },
  );
}

/** Whether a model passes the System use facet. No selection passes all. */
export function matchesSystemUseFilter(
  modelKey: string,
  selected: readonly AdminSystemUseFilter[],
): boolean {
  if (selected.length === 0) return true;
  const status = getSystemModelStatus(modelKey);
  if (status === null) return selected.includes(SYSTEM_USE_NONE);
  return selected.some((value) => value === status);
}
