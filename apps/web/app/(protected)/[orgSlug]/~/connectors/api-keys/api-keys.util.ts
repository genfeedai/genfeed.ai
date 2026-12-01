import {
  API_KEY_PERMISSION_GROUPS,
  API_KEY_SCOPE_PRESETS,
  resolveApiKeyPermissionLevels,
} from '@genfeedai/contracts/constants';
import type { ApiKeyPermissionLevels } from '@genfeedai/contracts/interfaces';
import type { ApiKey } from '@genfeedai/models/auth/api-key.model';

const DAY_MS = 86_400_000;

/** A key this close to its expiry date shows as expiring. */
export const API_KEY_EXPIRING_DAYS = 14;
/** A key unused for this long is offered in the clean-up. */
export const API_KEY_IDLE_DAYS = 30;

export type ApiKeyPresetId = 'mcp' | 'content' | 'read';

/** Presets fill the permission editor; each resource takes the level that covers the preset's scopes. */
export const API_KEY_PRESETS: readonly {
  id: ApiKeyPresetId;
  levels: ApiKeyPermissionLevels;
}[] = [
  {
    id: 'mcp',
    levels: resolveApiKeyPermissionLevels(API_KEY_SCOPE_PRESETS.mcp),
  },
  {
    id: 'content',
    levels: resolveApiKeyPermissionLevels(API_KEY_SCOPE_PRESETS.content),
  },
  {
    id: 'read',
    levels: resolveApiKeyPermissionLevels(API_KEY_SCOPE_PRESETS.read),
  },
];

const PERMISSION_RESOURCE_IDS = API_KEY_PERMISSION_GROUPS.flatMap((group) =>
  group.resources.map((resource) => resource.id),
);

/** The preset a set of levels equals exactly, or undefined when it matches none. */
export function matchApiKeyPreset(
  levels: ApiKeyPermissionLevels,
): ApiKeyPresetId | undefined {
  return API_KEY_PRESETS.find((preset) =>
    PERMISSION_RESOURCE_IDS.every(
      (id) => (levels[id] ?? 'none') === (preset.levels[id] ?? 'none'),
    ),
  )?.id;
}

/** How many resources a set of levels grants anything on. */
export function countGrantedResources(levels: ApiKeyPermissionLevels): number {
  return PERMISSION_RESOURCE_IDS.filter(
    (id) => levels[id] !== undefined && levels[id] !== 'none',
  ).length;
}

/**
 * What a key list shows of the key itself: its last 4 characters, never the
 * key. A key made before the last 4 were kept has none, so it shows dots.
 */
export function formatApiKeyTail(
  keyLastFour: string | null | undefined,
): string {
  return `gf_••••${keyLastFour || '••••'}`;
}

export type ApiKeyStatus = 'active' | 'expiring' | 'expired';

export function getApiKeyStatus(
  apiKey: Pick<ApiKey, 'expiresAt'>,
  now: number = Date.now(),
): ApiKeyStatus {
  if (!apiKey.expiresAt) {
    return 'active';
  }

  const left = new Date(apiKey.expiresAt).getTime() - now;
  if (left < 0) {
    return 'expired';
  }

  return left < API_KEY_EXPIRING_DAYS * DAY_MS ? 'expiring' : 'active';
}

export type ApiKeyStaleReason =
  | { kind: 'expired'; expiresAt: string }
  | { kind: 'neverUsed'; days: number }
  | { kind: 'idle'; days: number };

/** Why a key is worth cleaning up (expired, never used, idle for 30 days), or null while it is in use. */
export function getApiKeyStaleReason(
  apiKey: Pick<ApiKey, 'createdAt' | 'expiresAt' | 'lastUsedAt'>,
  now: number = Date.now(),
): ApiKeyStaleReason | null {
  if (apiKey.expiresAt && getApiKeyStatus(apiKey, now) === 'expired') {
    return { expiresAt: apiKey.expiresAt, kind: 'expired' };
  }

  if (!apiKey.lastUsedAt) {
    const days = Math.round(
      (now - new Date(apiKey.createdAt).getTime()) / DAY_MS,
    );
    return days > API_KEY_IDLE_DAYS ? { days, kind: 'neverUsed' } : null;
  }

  const days = Math.round(
    (now - new Date(apiKey.lastUsedAt).getTime()) / DAY_MS,
  );
  return days > API_KEY_IDLE_DAYS ? { days, kind: 'idle' } : null;
}
