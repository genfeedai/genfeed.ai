import { ModelLifecycle } from '@genfeedai/contracts';
import {
  applyOrgModelToggle,
  isModelEnabledForOrg,
  isModelInOrgBaseSet,
  type OrgModelCandidate,
  resolveOrgEnabledModels,
} from '@helpers/org-model-availability.helper';
import { describe, expect, it } from 'vitest';

const ORG = 'org_a';

const platform: OrgModelCandidate = {
  isActive: true,
  isPublic: true,
  key: 'google/veo-3',
  lifecycle: ModelLifecycle.AVAILABLE,
  organizationId: null,
};
const newerMajor: OrgModelCandidate = {
  ...platform,
  key: 'google/veo-4',
  lifecycle: ModelLifecycle.RECOMMENDED,
};
const legacy: OrgModelCandidate = {
  ...platform,
  key: 'google/veo-2',
  lifecycle: ModelLifecycle.LEGACY,
};
const retired: OrgModelCandidate = {
  ...platform,
  key: 'google/veo-1',
  lifecycle: ModelLifecycle.RETIRED,
};
const inactive: OrgModelCandidate = {
  ...platform,
  isActive: false,
  key: 'off/model',
};
const hidden: OrgModelCandidate = {
  ...platform,
  isPublic: false,
  key: 'heygen/avatar-engine',
};
const variant: OrgModelCandidate = {
  ...platform,
  isProviderVariant: true,
  key: 'kie/veo-3',
};
const ownTrained: OrgModelCandidate = {
  isActive: true,
  isPublic: false,
  key: 'genfeedai/org-a/face',
  lifecycle: ModelLifecycle.AVAILABLE,
  organizationId: ORG,
};
const otherOrgTrained: OrgModelCandidate = {
  ...ownTrained,
  key: 'genfeedai/org-b/face',
  organizationId: 'org_b',
};

describe('isModelInOrgBaseSet', () => {
  it.each([
    ['an available platform model', platform, true],
    ['a newer major beside an older one', newerMajor, true],
    ['a legacy model', legacy, false],
    ['a retired model', retired, false],
    ['an inactive model', inactive, false],
    ['a non-public platform model', hidden, false],
    ['a provider variant', variant, false],
    ["the organization's own trained model", ownTrained, true],
    ["another organization's trained model", otherOrgTrained, false],
  ])('%s → %s', (_label, model, expected) => {
    expect(isModelInOrgBaseSet(model, ORG)).toBe(expected);
  });
});

describe('isModelEnabledForOrg', () => {
  it.each([
    ['base model, no overrides', platform, {}, true],
    [
      'base model turned off',
      platform,
      { disabledModelKeys: ['google/veo-3'] },
      false,
    ],
    ['legacy model, no overrides', legacy, {}, false],
    [
      'legacy model turned on',
      legacy,
      { enabledModelKeys: ['google/veo-2'] },
      true,
    ],
    [
      'retired model listed as turned on',
      retired,
      { enabledModelKeys: ['google/veo-1'] },
      false,
    ],
    [
      'inactive model listed as turned on',
      inactive,
      { enabledModelKeys: ['off/model'] },
      false,
    ],
    [
      "another organization's model listed as turned on",
      otherOrgTrained,
      { enabledModelKeys: ['genfeedai/org-b/face'] },
      false,
    ],
    [
      'a variant listed as turned on',
      variant,
      { enabledModelKeys: ['kie/veo-3'] },
      false,
    ],
    ['own trained model, no overrides', ownTrained, null, true],
  ])('%s → %s', (_label, model, overrides, expected) => {
    expect(isModelEnabledForOrg(model, ORG, overrides)).toBe(expected);
  });
});

describe('resolveOrgEnabledModels', () => {
  it('keeps the base set minus opt-outs plus opt-ins, in input order', () => {
    const result = resolveOrgEnabledModels(
      [platform, newerMajor, legacy, retired, hidden, ownTrained],
      ORG,
      {
        disabledModelKeys: ['google/veo-4'],
        enabledModelKeys: ['heygen/avatar-engine', 'google/veo-1'],
      },
    );
    expect(result.map((model) => model.key)).toEqual([
      'google/veo-3',
      'heygen/avatar-engine',
      'genfeedai/org-a/face',
    ]);
  });
});

describe('applyOrgModelToggle', () => {
  it.each([
    [
      'turning a base model off records an opt-out',
      platform,
      false,
      {},
      { disabledModelKeys: ['google/veo-3'], enabledModelKeys: [] },
    ],
    [
      'turning a base model back on clears the opt-out',
      platform,
      true,
      { disabledModelKeys: ['google/veo-3', 'x/y'] },
      { disabledModelKeys: ['x/y'], enabledModelKeys: [] },
    ],
    [
      'turning a legacy model on records an opt-in',
      legacy,
      true,
      { enabledModelKeys: ['b/b'] },
      { disabledModelKeys: [], enabledModelKeys: ['b/b', 'google/veo-2'] },
    ],
    [
      'turning a legacy model off clears the opt-in',
      legacy,
      false,
      { enabledModelKeys: ['google/veo-2'] },
      { disabledModelKeys: [], enabledModelKeys: [] },
    ],
  ])('%s', (_label, model, isEnabled, overrides, expected) => {
    expect(applyOrgModelToggle(model, ORG, isEnabled, overrides)).toEqual(
      expected,
    );
  });
});
