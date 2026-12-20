import {
  PLATFORM_RELEASE_FLAG_KEYS,
  type PlatformReleaseFlagKey,
} from './release-items.constant';

/**
 * Product modules a superadmin can switch off for the whole platform from
 * Admin → Flags (#5468). Off hides the module's app-rail entry and
 * routes and answers its API with 404, except `studio`, which only hides
 * Playground so generation is never shut off (#8796). Every module defaults on.
 */
export const PLATFORM_MODULE_FLAG_KEYS = [
  'agent',
  'studio',
  'storyboard',
  'turbo',
  'motion',
  'clipper',
  'editor',
  'library',
  'publishing',
  'messages',
  'reply_bot',
  'discovery',
  'analytics',
  'ads',
  'automation',
] as const;

/** Seasonal collections stay hidden until an operator enables them. */
export const PLATFORM_SEASONAL_FLAG_KEYS = ['seasonal_christmas'] as const;

/**
 * Features that start paid third-party traffic. They stay off until an
 * operator accepts the cost.
 */
export const PLATFORM_PAID_INTAKE_FLAG_KEYS = ['x_mentions'] as const;

/**
 * Changes to what customers can spend. They stay off until an operator
 * switches the new rule on.
 */
export const PLATFORM_BILLING_FLAG_KEYS = ['weekly_usage_limit'] as const;

/**
 * New ways to open an account. They stay off until an operator opens them.
 */
export const PLATFORM_SIGNUP_FLAG_KEYS = ['agent_signup'] as const;

/**
 * Starting new model trainings. It stays off until an operator reopens
 * trainings; trainings already running still finish.
 */
export const PLATFORM_TRAINING_FLAG_KEYS = ['model_training'] as const;

/** Product features, switched from Admin → Flags. */
export const PLATFORM_FEATURE_FLAG_KEYS = [
  'library_canvas',
  'low_credits_banner',
  'turbo_ideas',
  ...PLATFORM_SEASONAL_FLAG_KEYS,
  ...PLATFORM_PAID_INTAKE_FLAG_KEYS,
  ...PLATFORM_BILLING_FLAG_KEYS,
  ...PLATFORM_SIGNUP_FLAG_KEYS,
  ...PLATFORM_TRAINING_FLAG_KEYS,
] as const;

export type PlatformModuleFlagKey = (typeof PLATFORM_MODULE_FLAG_KEYS)[number];
export type PlatformFeatureFlagKey =
  (typeof PLATFORM_FEATURE_FLAG_KEYS)[number];
export type PlatformFlagKey =
  | PlatformModuleFlagKey
  | PlatformFeatureFlagKey
  | PlatformReleaseFlagKey;

/** Same shape as `IPlatformFlags`, declared here so contracts stay acyclic. */
type PlatformFlagValues = Readonly<Record<PlatformFlagKey, boolean>>;

export const PLATFORM_FLAG_KEYS: readonly PlatformFlagKey[] = [
  ...PLATFORM_MODULE_FLAG_KEYS,
  ...PLATFORM_FEATURE_FLAG_KEYS,
  ...PLATFORM_RELEASE_FLAG_KEYS,
];

const PLATFORM_DEFAULT_OFF_FLAG_KEY_SET = new Set<string>([
  ...PLATFORM_RELEASE_FLAG_KEYS,
  ...PLATFORM_SEASONAL_FLAG_KEYS,
  ...PLATFORM_PAID_INTAKE_FLAG_KEYS,
  ...PLATFORM_BILLING_FLAG_KEYS,
  ...PLATFORM_SIGNUP_FLAG_KEYS,
  ...PLATFORM_TRAINING_FLAG_KEYS,
]);

/**
 * Releases, seasonal collections, paid intakes, billing rules, new signup
 * paths and new model trainings default off; everyday features default on.
 */
function isPlatformFlagDefaultOn(key: PlatformFlagKey): boolean {
  return !PLATFORM_DEFAULT_OFF_FLAG_KEY_SET.has(key);
}

/**
 * The flag each nested flag lives under. A flag is only in effect while its
 * whole parent chain is on: switching Studio off turns off every Studio
 * surface without touching their own stored switches. Unlisted flags are
 * top level.
 */
export const PLATFORM_FLAG_PARENTS: Readonly<
  Partial<Record<PlatformFlagKey, PlatformFlagKey>>
> = {
  seasonal_christmas: 'studio',
  turbo_ideas: 'turbo',
  library_canvas: 'library',
  reply_bot: 'messages',
  x_mentions: 'agent',
};

/** Direct children of `parent`, in `PLATFORM_FLAG_KEYS` order. */
export function getPlatformFlagChildren(
  parent: PlatformFlagKey,
): PlatformFlagKey[] {
  return PLATFORM_FLAG_KEYS.filter(
    (key) => PLATFORM_FLAG_PARENTS[key] === parent,
  );
}

/**
 * What a deployment gets until an operator changes a flag: modules and
 * everyday features on, seasonal collections, paid intakes, billing rules and
 * new signup paths off, releases preview-only.
 */
export const DEFAULT_PLATFORM_FLAGS: PlatformFlagValues = Object.freeze(
  Object.fromEntries(
    PLATFORM_FLAG_KEYS.map((key) => [key, isPlatformFlagDefaultOn(key)]),
  ) as Record<PlatformFlagKey, boolean>,
);

const PLATFORM_FLAG_KEY_SET = new Set<string>(PLATFORM_FLAG_KEYS);

export function isPlatformFlagKey(value: string): value is PlatformFlagKey {
  return PLATFORM_FLAG_KEY_SET.has(value);
}

/**
 * The one rule for "is this platform flag on": an explicit boolean wins, and
 * a flag the map does not carry takes its `DEFAULT_PLATFORM_FLAGS` value, so
 * an everyday feature added by a newer release is on while releases, seasonal
 * collections and paid intakes stay off. Every
 * surface (rail, Apps page, route gate, modules settings) asks through here.
 */
export function isPlatformFlagOn(
  flags: Readonly<Record<string, unknown>>,
  key: PlatformFlagKey,
): boolean {
  const value = flags[key];
  return typeof value === 'boolean' ? value : DEFAULT_PLATFORM_FLAGS[key];
}

/**
 * Narrow the persisted `flags` JSON. A missing, unknown or malformed entry
 * keeps its default: everyday features stay on; seasonal collections, paid
 * intakes and release items wait for an operator to enable them.
 */
export function parsePlatformFlags(value: unknown): PlatformFlagValues {
  const stored =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};

  return Object.fromEntries(
    PLATFORM_FLAG_KEYS.map((key) => [
      key,
      typeof stored[key] === 'boolean'
        ? stored[key]
        : isPlatformFlagDefaultOn(key),
    ]),
  ) as Record<PlatformFlagKey, boolean>;
}

/**
 * The flags in effect: a flag is on only while it and every flag above it in
 * `PLATFORM_FLAG_PARENTS` are on. Stored switches stay as the operator left
 * them; this is what the API guard and the app shells read.
 */
export function resolvePlatformFlags(
  flags: PlatformFlagValues,
): PlatformFlagValues {
  const isInEffect = (key: PlatformFlagKey): boolean => {
    const parent = PLATFORM_FLAG_PARENTS[key];
    return flags[key] && (parent === undefined || isInEffect(parent));
  };

  return Object.fromEntries(
    PLATFORM_FLAG_KEYS.map((key) => [key, isInEffect(key)]),
  ) as Record<PlatformFlagKey, boolean>;
}

/**
 * Platform module flags behind app-rail entries. Each app is its own module:
 * Playground follows `studio`, and Storyboard, Turbo, Motion, Clips and Editor
 * each have their own switch.
 */
export const APP_RAIL_FEATURE_FLAGS = {
  agent: 'agent',
  messages: 'messages',
  discovery: 'discovery',
  studio: 'studio',
  storyboard: 'storyboard',
  turbo: 'turbo',
  motion: 'motion',
  clipper: 'clipper',
  editor: 'editor',
  library: 'library',
  publishing: 'publishing',
  analytics: 'analytics',
  ads: 'ads',
  /** Merged workflows + automation surface. */
  automation: 'automation',
} as const satisfies Record<string, PlatformModuleFlagKey>;

/** Replies API + UI gate. */
export const REPLY_BOT_FEATURE_FLAG = 'reply_bot' satisfies PlatformFlagKey;

/** Library canvas view (formerly the `moodboard` route). */
export const LIBRARY_CANVAS_FEATURE_FLAG =
  'library_canvas' satisfies PlatformFlagKey;

/** Low-credits warning in the topbar credits pill. */
export const LOW_CREDITS_BANNER_FEATURE_FLAG =
  'low_credits_banner' satisfies PlatformFlagKey;

/** Batch idea projects (brand data → content ideas) in Studio batches (#5463). */
export const TURBO_IDEAS_FEATURE_FLAG = 'turbo_ideas' satisfies PlatformFlagKey;

/** Starting an agent thread by mentioning Genfeed on X (#13965). */
export const X_MENTIONS_FEATURE_FLAG = 'x_mentions' satisfies PlatformFlagKey;

/** Granting plan usage one week at a time (#13979). */
export const WEEKLY_USAGE_LIMIT_FEATURE_FLAG =
  'weekly_usage_limit' satisfies PlatformFlagKey;

/** Opening an account from an agent, before a person signs in (#6760). */
export const AGENT_SIGNUP_FEATURE_FLAG =
  'agent_signup' satisfies PlatformFlagKey;

/** Starting new model trainings (#14049). */
export const MODEL_TRAINING_FEATURE_FLAG =
  'model_training' satisfies PlatformFlagKey;

export type AppRailFeatureFlagApp = keyof typeof APP_RAIL_FEATURE_FLAGS;

export type AppRailFeatureFlagKey =
  (typeof APP_RAIL_FEATURE_FLAGS)[AppRailFeatureFlagApp];
