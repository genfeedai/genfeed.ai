import type {
  IByokProviderStatus,
  IOrganizationSetting,
} from '@genfeedai/contracts/interfaces';

export type MultiOrgFieldState<T> =
  | { kind: 'empty' }
  | { kind: 'uniform'; value: T }
  | { kind: 'mixed'; values: T[] };

/**
 * Compares one setting field across every organization whose settings loaded.
 * Returns `uniform` when every organization agrees, `mixed` when at least two
 * differ, and `empty` when no settings are loaded yet.
 */
export function resolveMultiOrgField<T>(
  settingsList: readonly IOrganizationSetting[],
  selector: (settings: IOrganizationSetting) => T,
  equals: (left: T, right: T) => boolean = Object.is,
): MultiOrgFieldState<T> {
  if (settingsList.length === 0) {
    return { kind: 'empty' };
  }

  const values = settingsList.map(selector);
  const first = values[0];
  const isUniform = values.every((value) => equals(value, first));

  return isUniform
    ? { kind: 'uniform', value: first }
    : { kind: 'mixed', values };
}

/** Order-insensitive set equality for string arrays such as webhook event types. */
export function areStringSetsEqual(
  left: readonly string[],
  right: readonly string[],
): boolean {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  if (leftSet.size !== rightSet.size) {
    return false;
  }
  for (const item of leftSet) {
    if (!rightSet.has(item)) {
      return false;
    }
  }
  return true;
}

export interface MultiOrgByokProviderSummary {
  /** Representative provider metadata (docsUrl, label, provider, requiresSecret). */
  status: IByokProviderStatus;
  /** True when organizations differ on whether a key is set or which key is stored. */
  isMixed: boolean;
  /** Number of responding organizations that have this provider connected. */
  connectedCount: number;
  /** Number of responding organizations that reported this provider. */
  totalCount: number;
}

/**
 * Aggregates BYOK provider statuses from multiple organizations into one list.
 * A provider is `isMixed` when some organizations have a key and others do not,
 * or when connected organizations carry different masked keys.
 */
export function summarizeMultiOrgByokProviders(
  providerLists: readonly (readonly IByokProviderStatus[])[],
): MultiOrgByokProviderSummary[] {
  const orderedProviders: string[] = [];
  const byProvider = new Map<string, IByokProviderStatus[]>();

  for (const list of providerLists) {
    for (const entry of list) {
      let bucket = byProvider.get(entry.provider);
      if (!bucket) {
        bucket = [];
        byProvider.set(entry.provider, bucket);
        orderedProviders.push(entry.provider);
      }
      bucket.push(entry);
    }
  }

  return orderedProviders.map((provider) => {
    const entries = byProvider.get(provider) ?? [];
    const connected = entries.filter(
      (entry) => entry.hasKey && entry.isEnabled,
    );
    const connectedCount = connected.length;
    const totalCount = entries.length;
    const distinctMasks = new Set(
      connected.map((entry) => entry.maskedKey ?? ''),
    );
    const isMixed =
      totalCount > 1 &&
      ((connectedCount > 0 && connectedCount < totalCount) ||
        distinctMasks.size > 1);
    const representative = connected[0] ?? entries[0];

    return {
      connectedCount,
      isMixed,
      status: isMixed
        ? {
            ...representative,
            hasKey: connectedCount > 0,
            isEnabled: connectedCount > 0,
            maskedKey: null,
          }
        : representative,
      totalCount,
    };
  });
}
