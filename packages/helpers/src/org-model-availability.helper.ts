import { ModelLifecycle } from '@genfeedai/contracts';

/**
 * What an organization changed against the platform catalog, by model key.
 * Nothing else about its models is stored: a model added to or retired from
 * the catalog reaches every organization without a write to any of them.
 */
export interface OrgModelOverrides {
  /** Base-set models the organization turned off. */
  disabledModelKeys?: readonly string[] | null;
  /** Models outside the base set the organization turned on. */
  enabledModelKeys?: readonly string[] | null;
}

/** The fields the rule reads from a model row. */
export interface OrgModelCandidate {
  key: string;
  isActive?: boolean | null;
  isPublic?: boolean | null;
  isProviderVariant?: boolean | null;
  lifecycle?: string | null;
  organizationId?: string | null;
}

const BASE_LIFECYCLES: ReadonlySet<string> = new Set([
  ModelLifecycle.RECOMMENDED,
  ModelLifecycle.AVAILABLE,
]);

/**
 * A row an organization could ever use: live, not retired, not a provider
 * variant (variants are reached through their canonical model), and either a
 * platform row or the organization's own.
 */
export function isModelCallableForOrg(
  model: OrgModelCandidate,
  organizationId: string,
): boolean {
  if (!model.key.trim()) return false;
  if (model.isActive === false) return false;
  if (model.isProviderVariant === true) return false;
  if (model.lifecycle === ModelLifecycle.RETIRED) return false;
  return !model.organizationId || model.organizationId === organizationId;
}

/**
 * The base set every organization starts from. A platform model is in it when
 * the catalog offers it (public, RECOMMENDED or AVAILABLE). An organization's
 * own models (trained models) are always in its own base set. A newer major
 * version never pushes an older live one out.
 */
export function isModelInOrgBaseSet(
  model: OrgModelCandidate,
  organizationId: string,
): boolean {
  if (!isModelCallableForOrg(model, organizationId)) return false;
  if (model.organizationId === organizationId) return true;
  return (
    model.isPublic !== false &&
    BASE_LIFECYCLES.has(String(model.lifecycle ?? ModelLifecycle.AVAILABLE))
  );
}

/**
 * Whether the organization can use the model: a base-set model it did not turn
 * off, or a callable model outside the base set it turned on. A retired,
 * inactive, variant or other organization's model never qualifies, whatever
 * the overrides say.
 */
export function isModelEnabledForOrg(
  model: OrgModelCandidate,
  organizationId: string,
  overrides: OrgModelOverrides | null | undefined,
): boolean {
  if (!isModelCallableForOrg(model, organizationId)) return false;
  const key = model.key.trim();
  if (isModelInOrgBaseSet(model, organizationId)) {
    return !(overrides?.disabledModelKeys ?? []).includes(key);
  }
  return (overrides?.enabledModelKeys ?? []).includes(key);
}

/** The models of `candidates` the organization can use. */
export function resolveOrgEnabledModels<T extends OrgModelCandidate>(
  candidates: readonly T[],
  organizationId: string,
  overrides: OrgModelOverrides | null | undefined,
): T[] {
  return candidates.filter((model) =>
    isModelEnabledForOrg(model, organizationId, overrides),
  );
}

/**
 * Applies one toggle to the stored overrides. Turning a base-set model on
 * clears its opt-out; turning a model outside the base set on records the
 * opt-in. Turning off does the reverse. Each list stays sorted and unique.
 */
export function applyOrgModelToggle(
  model: OrgModelCandidate,
  organizationId: string,
  isEnabled: boolean,
  overrides: OrgModelOverrides | null | undefined,
): { disabledModelKeys: string[]; enabledModelKeys: string[] } {
  const key = model.key.trim();
  const disabled = new Set(overrides?.disabledModelKeys ?? []);
  const enabled = new Set(overrides?.enabledModelKeys ?? []);
  if (isModelInOrgBaseSet(model, organizationId)) {
    if (isEnabled) disabled.delete(key);
    else disabled.add(key);
    enabled.delete(key);
  } else {
    if (isEnabled) enabled.add(key);
    else enabled.delete(key);
    disabled.delete(key);
  }
  return {
    disabledModelKeys: [...disabled].sort(),
    enabledModelKeys: [...enabled].sort(),
  };
}
