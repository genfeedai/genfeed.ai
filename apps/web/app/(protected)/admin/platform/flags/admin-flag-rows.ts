import {
  getPlatformFlagChildren,
  PLATFORM_FLAG_KEYS,
  PLATFORM_FLAG_PARENTS,
  PLATFORM_MODULE_FLAG_KEYS,
  PLATFORM_RELEASE_FLAG_KEYS,
  type PlatformFlagKey,
} from '@genfeedai/contracts/constants';
import type { IPlatformFlags } from '@genfeedai/contracts/interfaces';
import type {
  AdminFlagAccess,
  AdminFlagRow,
} from '@/features/admin/props/admin-flags.props';

const RELEASE_PREFIX = /^release_/;
const MODULE_KEY_SET = new Set<PlatformFlagKey>(PLATFORM_MODULE_FLAG_KEYS);
const RELEASE_KEY_SET = new Set<PlatformFlagKey>(PLATFORM_RELEASE_FLAG_KEYS);

/** The module whose row a release item with no module of its own sits under. */
const RELEASE_ONLY_PARENT: Readonly<Record<string, PlatformFlagKey>> = {
  release_analytics_breakouts: 'analytics',
  release_analytics_brands: 'analytics',
  release_analytics_hooks: 'analytics',
  release_analytics_insights: 'analytics',
  release_analytics_outliers: 'analytics',
  release_analytics_performance_lab: 'analytics',
  release_analytics_streaks: 'analytics',
  release_campaigns: 'publishing',
};

function releaseKeyOf(key: PlatformFlagKey): PlatformFlagKey | undefined {
  const releaseKey = `release_${key}` as PlatformFlagKey;
  return RELEASE_KEY_SET.has(releaseKey) ? releaseKey : undefined;
}

function nestedFlagKeysOf(key: PlatformFlagKey): PlatformFlagKey[] {
  return getPlatformFlagChildren(key).flatMap((child) => [
    child,
    ...nestedFlagKeysOf(child),
  ]);
}

function depthOf(key: PlatformFlagKey): number {
  let depth = 0;
  let parent = PLATFORM_FLAG_PARENTS[key];
  while (parent !== undefined) {
    depth += 1;
    parent = PLATFORM_FLAG_PARENTS[parent];
  }
  return depth;
}

/**
 * One row per product flag. A module and its release switch share a row, so
 * the operator reads one answer (Off, Preview or Released) instead of two
 * switches. Features nested under a module and the release items that live
 * inside one (Campaigns, the Analytics pages) follow it, indented.
 */
export function buildAdminFlagRows(): AdminFlagRow[] {
  const claimed = new Set<PlatformFlagKey>();
  const rows: AdminFlagRow[] = [];
  const topLevel = PLATFORM_FLAG_KEYS.filter(
    (key) =>
      PLATFORM_FLAG_PARENTS[key] === undefined && !RELEASE_KEY_SET.has(key),
  );

  for (const key of topLevel) {
    const releaseKey = releaseKeyOf(key);
    if (releaseKey) claimed.add(releaseKey);
    rows.push({ depth: 0, enabledKey: key, flagKey: key, releaseKey });

    for (const child of nestedFlagKeysOf(key)) {
      rows.push({
        depth: depthOf(child),
        enabledKey: child,
        flagKey: child,
      });
    }
    for (const releaseOnly of PLATFORM_RELEASE_FLAG_KEYS) {
      if (RELEASE_ONLY_PARENT[releaseOnly] !== key) continue;
      claimed.add(releaseOnly);
      rows.push({
        depth: 1,
        flagKey: releaseOnly,
        releaseKey: releaseOnly,
      });
    }
  }

  // A release item nobody placed yet still gets a row, so it can never vanish.
  for (const releaseKey of PLATFORM_RELEASE_FLAG_KEYS) {
    if (!claimed.has(releaseKey) && !isPairedWithModule(releaseKey)) {
      rows.push({ depth: 0, flagKey: releaseKey, releaseKey });
    }
  }

  return rows;
}

function isPairedWithModule(releaseKey: PlatformFlagKey): boolean {
  const moduleKey = releaseKey.replace(RELEASE_PREFIX, '') as PlatformFlagKey;
  return MODULE_KEY_SET.has(moduleKey);
}

/** The highest switched-off flag above `key`, which is what keeps it off. */
export function blockingAncestorOf(
  key: PlatformFlagKey,
  flags: IPlatformFlags,
): PlatformFlagKey | null {
  let blocking: PlatformFlagKey | null = null;
  let parent = PLATFORM_FLAG_PARENTS[key];
  while (parent !== undefined) {
    if (!flags[parent]) {
      blocking = parent;
    }
    parent = PLATFORM_FLAG_PARENTS[parent];
  }
  return blocking;
}

/** Off, Preview (on, but only preview organizations see it) or Released. */
export function accessOf(
  row: AdminFlagRow,
  flags: IPlatformFlags,
): AdminFlagAccess {
  if (row.enabledKey && !flags[row.enabledKey]) {
    return 'off';
  }
  if (row.releaseKey) {
    return flags[row.releaseKey] ? 'released' : 'preview';
  }
  return 'released';
}

/** What organizations see: Off while a parent holds the flag off, whatever its own switch says. */
export function seenByAccessOf(
  row: AdminFlagRow,
  flags: IPlatformFlags,
  effectiveFlags: IPlatformFlags,
): AdminFlagAccess {
  if (row.enabledKey && !effectiveFlags[row.enabledKey]) {
    return 'off';
  }
  return accessOf(row, flags);
}

/** The flags to write so the row reads `access`; at most two per change. */
export function flagsForAccess(
  row: AdminFlagRow,
  access: AdminFlagAccess,
): Partial<Record<PlatformFlagKey, boolean>> {
  const patch: Partial<Record<PlatformFlagKey, boolean>> = {};
  if (row.enabledKey) {
    patch[row.enabledKey] = access !== 'off';
  }
  if (row.releaseKey && access !== 'off') {
    patch[row.releaseKey] = access === 'released';
  }
  return patch;
}

/** The access choices a row can take: no Preview without a release switch, no Off without a module switch. */
export function accessChoicesOf(row: AdminFlagRow): AdminFlagAccess[] {
  return [
    ...(row.enabledKey ? (['off'] as const) : []),
    ...(row.releaseKey ? (['preview'] as const) : []),
    'released',
  ];
}

/** The release item id behind a row's release flag, e.g. `turbo` for `release_turbo`. */
export function releaseItemIdOf(row: AdminFlagRow): string | null {
  return row.releaseKey ? row.releaseKey.replace(RELEASE_PREFIX, '') : null;
}
