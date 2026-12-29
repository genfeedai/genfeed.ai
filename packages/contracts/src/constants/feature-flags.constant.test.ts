import { describe, expect, it } from 'vitest';
import {
  APP_RAIL_FEATURE_FLAGS,
  DEFAULT_PLATFORM_FLAGS,
  getPlatformFlagChildren,
  isPlatformFlagKey,
  isPlatformFlagOn,
  PLATFORM_BILLING_FLAG_KEYS,
  PLATFORM_FLAG_KEYS,
  PLATFORM_FLAG_PARENTS,
  PLATFORM_MODULE_FLAG_KEYS,
  PLATFORM_PAID_INTAKE_FLAG_KEYS,
  PLATFORM_SEASONAL_FLAG_KEYS,
  PLATFORM_SIGNUP_FLAG_KEYS,
  PLATFORM_TRAINING_FLAG_KEYS,
  parsePlatformFlags,
  resolvePlatformFlags,
} from './feature-flags.constant';
import {
  PLATFORM_RELEASE_FLAG_KEYS,
  type PlatformReleaseFlagKey,
} from './release-items.constant';

describe('platform flags (#5468)', () => {
  it('defaults everyday features on and releases, seasonal collections, paid intakes, billing rules, signup paths and trainings off', () => {
    expect(Object.keys(DEFAULT_PLATFORM_FLAGS).sort()).toEqual(
      [...PLATFORM_FLAG_KEYS].sort(),
    );
    for (const key of PLATFORM_FLAG_KEYS) {
      expect(DEFAULT_PLATFORM_FLAGS[key]).toBe(
        !PLATFORM_RELEASE_FLAG_KEYS.includes(key as PlatformReleaseFlagKey) &&
          !PLATFORM_SEASONAL_FLAG_KEYS.some(
            (seasonalKey) => seasonalKey === key,
          ) &&
          !PLATFORM_PAID_INTAKE_FLAG_KEYS.some((paidKey) => paidKey === key) &&
          !PLATFORM_BILLING_FLAG_KEYS.some(
            (billingKey) => billingKey === key,
          ) &&
          !PLATFORM_SIGNUP_FLAG_KEYS.some((signupKey) => signupKey === key) &&
          !PLATFORM_TRAINING_FLAG_KEYS.some(
            (trainingKey) => trainingKey === key,
          ),
      );
    }
  });

  it('keeps X mentions off until an operator turns them on', () => {
    expect(isPlatformFlagOn({}, 'x_mentions')).toBe(false);
    expect(resolvePlatformFlags(parsePlatformFlags({})).x_mentions).toBe(false);
    expect(
      resolvePlatformFlags(parsePlatformFlags({ x_mentions: true })).x_mentions,
    ).toBe(true);
    expect(
      resolvePlatformFlags(
        parsePlatformFlags({ agent: false, x_mentions: true }),
      ).x_mentions,
    ).toBe(false);
  });

  it('keeps the weekly usage limit off until an operator turns it on', () => {
    expect(
      resolvePlatformFlags(parsePlatformFlags({})).weekly_usage_limit,
    ).toBe(false);
    expect(
      resolvePlatformFlags(parsePlatformFlags({ weekly_usage_limit: true }))
        .weekly_usage_limit,
    ).toBe(true);
  });

  it('keeps agent signup off until an operator opens it', () => {
    expect(resolvePlatformFlags(parsePlatformFlags({})).agent_signup).toBe(
      false,
    );
    expect(
      resolvePlatformFlags(parsePlatformFlags({ agent_signup: true }))
        .agent_signup,
    ).toBe(true);
  });

  it('keeps new trainings paused until an operator reopens them (#14049)', () => {
    expect(isPlatformFlagOn({}, 'model_training')).toBe(false);
    expect(resolvePlatformFlags(parsePlatformFlags({})).model_training).toBe(
      false,
    );
    expect(
      resolvePlatformFlags(parsePlatformFlags({ model_training: true }))
        .model_training,
    ).toBe(true);
  });

  it('turns a flag off only on an explicit false', () => {
    const flags = parsePlatformFlags({
      analytics: 'false',
      retired_flag: false,
      studio: false,
    });

    expect(flags.studio).toBe(false);
    expect(flags.analytics).toBe(true);
    expect(flags).not.toHaveProperty('retired_flag');
  });

  it.each([null, undefined, 'studio', [false]])(
    'keeps the defaults for a malformed column (%j)',
    (value) => {
      expect(parsePlatformFlags(value)).toEqual(DEFAULT_PLATFORM_FLAGS);
    },
  );

  it('gates every app-rail entry with a module flag', () => {
    for (const key of Object.values(APP_RAIL_FEATURE_FLAGS)) {
      expect(PLATFORM_MODULE_FLAG_KEYS).toContain(key);
    }
  });

  it('gives each Studio app its own module flag, not nested under studio', () => {
    for (const key of ['storyboard', 'turbo', 'motion', 'clipper', 'editor']) {
      expect(PLATFORM_MODULE_FLAG_KEYS).toContain(key);
      expect(PLATFORM_FLAG_PARENTS).not.toHaveProperty(key);
    }
    expect(getPlatformFlagChildren('studio')).toEqual(['seasonal_christmas']);
    expect(getPlatformFlagChildren('turbo')).toEqual(['turbo_ideas']);
    expect(getPlatformFlagChildren('agent')).toEqual(['x_mentions']);
  });

  it('only nests registered flags under registered parents', () => {
    for (const [child, parent] of Object.entries(PLATFORM_FLAG_PARENTS)) {
      expect(isPlatformFlagKey(child)).toBe(true);
      expect(isPlatformFlagKey(parent)).toBe(true);
    }
  });

  it('turns a nested flag off while any flag above it is off', () => {
    const flags = resolvePlatformFlags(
      parsePlatformFlags({ library: false, turbo: true }),
    );

    expect(flags.library).toBe(false);
    expect(flags.library_canvas).toBe(false);
    expect(flags.turbo).toBe(true);
    expect(flags.turbo_ideas).toBe(true);
  });

  it('keeps a parent on when only a nested flag is off', () => {
    const flags = resolvePlatformFlags(parsePlatformFlags({ turbo: false }));

    expect(flags.studio).toBe(true);
    expect(flags.motion).toBe(true);
    expect(flags.turbo).toBe(false);
    expect(flags.turbo_ideas).toBe(false);
  });

  it('preserves deployment defaults when resolving parents', () => {
    expect(resolvePlatformFlags(DEFAULT_PLATFORM_FLAGS)).toEqual(
      DEFAULT_PLATFORM_FLAGS,
    );
  });

  it('recognises only registered keys', () => {
    expect(isPlatformFlagKey('reply_bot')).toBe(true);
    expect(isPlatformFlagKey('app_switcher_studio')).toBe(false);
  });

  it.each([
    ['an explicit true', { motion: true }, 'motion', true],
    ['an explicit false', { motion: false }, 'motion', false],
    ['a missing module', {}, 'motion', true],
    ['a missing release flag', {}, PLATFORM_RELEASE_FLAG_KEYS[0], false],
    ['a non-boolean value', { motion: 'no' }, 'motion', true],
    ['an unrelated key', { studio: false }, 'motion', true],
  ] as const)('answers %s with one rule', (_label, flags, key, expected) => {
    expect(isPlatformFlagOn(flags, key)).toBe(expected);
  });
});
