import { describe, expect, it } from 'vitest';
import {
  isOrganizationModuleOffered,
  isOrganizationModuleSwitchedOff,
  ORGANIZATION_MODULE_IDS,
  ORGANIZATION_MODULES,
  type OrganizationModuleAccessInput,
  parseOrganizationModuleOverrides,
  resolveOrganizationModuleAccess,
  resolveOrganizationModulePreferences,
  resolveOrganizationModulePresentationAccess,
} from './organization-modules.constant';

const cloud: OrganizationModuleAccessInput = {
  moduleId: 'playground',
  isSettingsLoaded: true,
  hasOrganizationBilling: true,
  hasPaidSubscription: false,
  operation: 'write',
};

/** Releases the migration stores: the modules released before this change. */
const RELEASED = {
  release_analytics: true,
  release_discovery: true,
  release_publishing: true,
  release_turbo: true,
};

const UNRELEASED_MODULE_IDS = [
  'playground',
  'storyboard',
  'motion',
  'clipper',
  'editor',
  'automation',
  'messages',
] as const;

describe('release is presentation only', () => {
  it.each(UNRELEASED_MODULE_IDS)(
    'admits new %s work for a paid organization',
    (moduleId) => {
      expect(
        resolveOrganizationModuleAccess({
          ...cloud,
          moduleId,
          hasPaidSubscription: true,
        }),
      ).toEqual({ isAllowed: true, reason: null });
    },
  );

  it.each(['playground', 'storyboard', 'motion', 'clipper', 'editor'] as const)(
    'admits new %s work without a subscription',
    (moduleId) => {
      expect(resolveOrganizationModuleAccess({ ...cloud, moduleId })).toEqual({
        isAllowed: true,
        reason: null,
      });
    },
  );

  it.each(['automation', 'messages', 'discovery'] as const)(
    'admits new %s work without a paid subscription under usage-based credits',
    (moduleId) => {
      expect(resolveOrganizationModuleAccess({ ...cloud, moduleId })).toEqual({
        isAllowed: true,
        reason: null,
      });
    },
  );

  it('keeps reads, exports and cancellation available', () => {
    for (const operation of ['read', 'export', 'cancel'] as const) {
      expect(
        resolveOrganizationModuleAccess({
          ...cloud,
          moduleId: 'automation',
          operation,
        }),
      ).toEqual({ isAllowed: true, reason: null });
    }
  });

  it('hides unreleased modules from cloud navigation without preview', () => {
    const settings = {
      hasOrganizationBilling: true,
      moduleOverrides: { clipper: true, automation: true, turbo: true },
    };
    const preferences = resolveOrganizationModulePreferences(
      settings,
      RELEASED,
    );
    expect(preferences?.clipper).toBe(false);
    expect(preferences?.automation).toBe(false);
    expect(preferences?.turbo).toBe(true);
    expect(
      resolveOrganizationModulePreferences(
        { ...settings, isReleasePreviewEnabled: true },
        RELEASED,
      )?.clipper,
    ).toBe(true);
    expect(
      resolveOrganizationModulePreferences(settings, {
        ...RELEASED,
        release_clipper: true,
      })?.clipper,
    ).toBe(true);
    expect(
      resolveOrganizationModulePresentationAccess(
        settings,
        'clipper',
        RELEASED,
      ),
    ).toEqual({ isAllowed: false, reason: 'unreleased' });
  });

  it('hides Playground and Storyboard by default on cloud while keeping their backend admission open', () => {
    const settings = { hasOrganizationBilling: true, moduleOverrides: {} };
    const unreleased = resolveOrganizationModulePreferences(settings, {});
    expect(unreleased?.playground).toBe(false);
    expect(unreleased?.storyboard).toBe(false);
    expect(
      resolveOrganizationModulePresentationAccess(settings, 'playground', {}),
    ).toEqual({ isAllowed: false, reason: 'disabled' });
    expect(
      resolveOrganizationModuleAccess({ ...cloud, moduleId: 'playground' }),
    ).toEqual({ isAllowed: true, reason: null });
    expect(
      isOrganizationModuleSwitchedOff('playground', { studio: false }),
    ).toBe(false);
    for (const moduleId of ['storyboard'] as const) {
      expect(
        resolveOrganizationModulePresentationAccess(settings, moduleId, {}),
      ).toEqual({ isAllowed: false, reason: 'unreleased' });
      expect(resolveOrganizationModuleAccess({ ...cloud, moduleId })).toEqual({
        isAllowed: true,
        reason: null,
      });
    }
    const released = resolveOrganizationModulePreferences(settings, {
      release_storyboard: true,
    });
    expect(released?.playground).toBe(false);
    expect(released?.storyboard).toBe(false);
    expect(
      resolveOrganizationModulePreferences(
        { ...settings, moduleOverrides: { playground: true } },
        {},
      )?.playground,
    ).toBe(true);
    expect(
      resolveOrganizationModulePreferences(
        {
          ...settings,
          moduleOverrides: { storyboard: true },
        },
        { release_storyboard: true },
      )?.storyboard,
    ).toBe(true);
    expect(
      resolveOrganizationModulePreferences(
        { hasOrganizationBilling: false, moduleOverrides: {} },
        {},
      )?.storyboard,
    ).toBe(true);
  });
});

describe('offered modules', () => {
  const settings = { hasOrganizationBilling: true, moduleOverrides: {} };

  it('offers only released modules whose platform switch is on', () => {
    expect(
      ORGANIZATION_MODULE_IDS.filter((moduleId) =>
        isOrganizationModuleOffered(moduleId, settings, RELEASED),
      ),
    ).toEqual(['playground', 'publishing', 'analytics', 'turbo', 'discovery']);
  });

  it('drops a module switched off for the platform', () => {
    expect(
      isOrganizationModuleOffered('turbo', settings, {
        ...RELEASED,
        turbo: false,
      }),
    ).toBe(false);
    expect(
      isOrganizationModuleOffered('playground', settings, {
        ...RELEASED,
        studio: false,
      }),
    ).toBe(false);
  });

  it('offers everything on self-hosted and on release preview', () => {
    for (const audience of [
      { hasOrganizationBilling: false },
      { hasOrganizationBilling: true, isReleasePreviewEnabled: true },
    ]) {
      expect(
        ORGANIZATION_MODULE_IDS.every((moduleId) =>
          isOrganizationModuleOffered(moduleId, audience, {}),
        ),
      ).toBe(true);
    }
  });

  it('offers nothing while settings are unknown', () => {
    expect(isOrganizationModuleOffered('playground', null, RELEASED)).toBe(
      false,
    );
  });
});

describe('organization module preference display', () => {
  it('resolves the settled server defaults independently of subscription eligibility', () => {
    expect(
      resolveOrganizationModulePreferences(
        { hasOrganizationBilling: true, moduleOverrides: {} },
        RELEASED,
      ),
    ).toEqual({
      playground: false,
      storyboard: false,
      publishing: true,
      analytics: true,
      ads: false,
      motion: false,
      clipper: false,
      turbo: false,
      editor: false,
      automation: false,
      messages: false,
      discovery: true,
    });
    expect(
      resolveOrganizationModulePreferences(
        { hasOrganizationBilling: true, moduleOverrides: {} },
        { ...RELEASED, release_automation: true, release_messages: true },
      ),
    ).toMatchObject({
      automation: true,
      messages: true,
      playground: false,
      storyboard: false,
    });
  });
  it('honors explicit hides, including Playground and Storyboard', () => {
    const preferences = resolveOrganizationModulePreferences(
      {
        hasOrganizationBilling: false,
        moduleOverrides: {
          clipper: false,
          automation: true,
          playground: false,
          storyboard: false,
        },
      },
      {},
    );
    expect(preferences?.clipper).toBe(false);
    expect(preferences?.motion).toBe(true);
    expect(preferences?.automation).toBe(true);
    expect(preferences?.playground).toBe(false);
    expect(preferences?.storyboard).toBe(false);
  });
  it.each([
    null,
    undefined,
    {},
    { hasOrganizationBilling: 'true', moduleOverrides: {} },
    { hasOrganizationBilling: true, moduleOverrides: { clipper: 'true' } },
  ])(
    'does not guess a preference snapshot from unavailable data: %j',
    (settings) => {
      expect(
        resolveOrganizationModulePreferences(settings, RELEASED),
      ).toBeNull();
    },
  );
});

describe('organization module admission', () => {
  it.each(ORGANIZATION_MODULE_IDS)(
    'does not require a subscription paywall for %s under credit-pack access',
    (moduleId) => {
      expect(ORGANIZATION_MODULES[moduleId].requiresSubscription).toBe(false);
      expect(
        resolveOrganizationModuleAccess({ ...cloud, moduleId }).isAllowed,
      ).toBe(true);
    },
  );
  it.each(['automation', 'messages', 'discovery'] as const)(
    'admits %s writes even when paid subscription status is unknown',
    (moduleId) => {
      expect(
        resolveOrganizationModuleAccess({
          ...cloud,
          moduleId,
          hasPaidSubscription: null,
        }),
      ).toEqual({ isAllowed: true, reason: null });
    },
  );
  it.each(ORGANIZATION_MODULE_IDS)(
    'preserves existing %s reads and exports when entitlement is unknown',
    (moduleId) => {
      for (const operation of ['read', 'export'] as const) {
        expect(
          resolveOrganizationModuleAccess({
            ...cloud,
            moduleId,
            isSettingsLoaded: false,
            hasPaidSubscription: null,
            operation,
          }).isAllowed,
        ).toBe(true);
      }
    },
  );
  it('blocks new work when settings are unresolved', () => {
    expect(
      resolveOrganizationModuleAccess({ ...cloud, isSettingsLoaded: false })
        .reason,
    ).toBe('unavailable');
  });
  it.each(ORGANIZATION_MODULE_IDS)(
    'preserves self-hosted %s access without organization billing',
    (moduleId) => {
      expect(
        resolveOrganizationModuleAccess({
          ...cloud,
          moduleId,
          hasOrganizationBilling: false,
          hasPaidSubscription: null,
        }).isAllowed,
      ).toBe(true);
    },
  );
  it.each<unknown>([
    null,
    [],
    'turbo',
    { typo: true },
    { turbo: 1 },
    { clipper: null },
    { constructor: true },
  ])('rejects %j on writes', (candidate) => {
    expect(parseOrganizationModuleOverrides(candidate)).toBeNull();
  });

  it('keeps known module switches and drops unset ones', () => {
    expect(
      parseOrganizationModuleOverrides({
        automation: true,
        editor: undefined,
        playground: false,
        turbo: false,
      }),
    ).toEqual({ automation: true, playground: false, turbo: false });
    expect(parseOrganizationModuleOverrides({})).toEqual({});
  });
});

describe('module presentation', () => {
  it.each(['automation', 'messages', 'discovery'] as const)(
    'allows %s presentation when shown without a paid subscription',
    (moduleId) => {
      const settings = {
        hasOrganizationBilling: true,
        isReleasePreviewEnabled: true,
        moduleOverrides: { [moduleId]: true },
      };
      expect(
        resolveOrganizationModulePresentationAccess(settings, moduleId, {}),
      ).toEqual({ isAllowed: true, reason: null });
      expect(
        resolveOrganizationModulePresentationAccess(
          { ...settings, hasPaidModuleSubscription: false },
          moduleId,
          {},
        ),
      ).toEqual({ isAllowed: true, reason: null });
      expect(
        resolveOrganizationModulePresentationAccess(
          { ...settings, hasPaidModuleSubscription: true },
          moduleId,
          {},
        ),
      ).toEqual({ isAllowed: true, reason: null });
    },
  );
  it('rejects malformed module overrides', () => {
    for (const moduleOverrides of [null, [], 'on', { turbo: 'true' }]) {
      expect(
        resolveOrganizationModulePresentationAccess(
          { hasOrganizationBilling: true, moduleOverrides },
          'turbo',
          RELEASED,
        ),
      ).toEqual({ isAllowed: false, reason: 'unavailable' });
    }
  });
  it('reports a module the organization hides as disabled, whatever its grant', () => {
    expect(
      resolveOrganizationModulePresentationAccess(
        {
          hasOrganizationBilling: true,
          moduleOverrides: { discovery: false },
          hasPaidModuleSubscription: true,
        },
        'discovery',
        RELEASED,
      ),
    ).toEqual({ isAllowed: false, reason: 'disabled' });
    expect(
      resolveOrganizationModulePresentationAccess(
        {
          hasOrganizationBilling: true,
          moduleOverrides: { playground: false },
        },
        'playground',
        {},
      ),
    ).toEqual({ isAllowed: false, reason: 'disabled' });
  });
  it('preserves self-hosted and credit-based work without a paid grant', () => {
    expect(
      resolveOrganizationModulePresentationAccess(
        { hasOrganizationBilling: false, moduleOverrides: {} },
        'automation',
        {},
      ),
    ).toEqual({ isAllowed: true, reason: null });
    expect(
      resolveOrganizationModulePresentationAccess(
        { hasOrganizationBilling: true, moduleOverrides: { playground: true } },
        'playground',
        {},
      ),
    ).toEqual({ isAllowed: true, reason: null });
  });
});

describe('existing work cancellation', () => {
  it('allows stopping existing Motion work', () => {
    expect(
      resolveOrganizationModuleAccess({
        ...cloud,
        moduleId: 'motion',
        operation: 'cancel',
      }),
    ).toEqual({ isAllowed: true, reason: null });
  });
  it('does not require unavailable billing/settings to stop an already authorized job', () => {
    expect(
      resolveOrganizationModuleAccess({
        ...cloud,
        moduleId: 'automation',
        operation: 'cancel',
        hasPaidSubscription: null,
        isSettingsLoaded: false,
      }),
    ).toEqual({ isAllowed: true, reason: null });
  });
});
