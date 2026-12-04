import {
  type ModelsQueryDto,
  SYSTEM_USE_NONE,
} from '@api/collections/models/dto/models-query.dto';
import type { SystemModelPinStatus } from '@genfeedai/contracts';
import {
  getSystemModelKeysByStatus,
  SYSTEM_PINNED_MODEL_KEYS,
} from '@genfeedai/contracts/constants';

type MatchConditions = Record<string, unknown>;

/**
 * Lifecycle hides models by stage, but a model the system pins to an operation
 * always stays listed. System use narrows to the models in those states.
 */
export function withLifecycleAndSystemUse(
  matchConditions: MatchConditions,
  query: ModelsQueryDto,
): MatchConditions {
  const clauses: unknown[] = [];

  if (query.lifecycles?.length) {
    clauses.push({
      OR: [
        { lifecycle: { in: query.lifecycles } },
        { key: { in: SYSTEM_PINNED_MODEL_KEYS } },
      ],
    });
  }

  if (query.systemUse?.length) {
    const statuses = query.systemUse.filter(
      (value): value is SystemModelPinStatus => value !== SYSTEM_USE_NONE,
    );
    const systemUse: unknown[] = [];
    if (statuses.length > 0) {
      systemUse.push({ key: { in: getSystemModelKeysByStatus(statuses) } });
    }
    if (query.systemUse.includes(SYSTEM_USE_NONE)) {
      systemUse.push({ key: { notIn: SYSTEM_PINNED_MODEL_KEYS } });
    }
    clauses.push({ OR: systemUse });
  }

  if (clauses.length === 0) return matchConditions;

  const existing = Array.isArray(matchConditions.AND)
    ? matchConditions.AND
    : [];
  return { ...matchConditions, AND: [...existing, ...clauses] };
}
