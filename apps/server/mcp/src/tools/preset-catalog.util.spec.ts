import { CINEMATIC_SHORTS } from '@genfeedai/contracts/constants/cinematic-shorts.constant';
import { PRESET_CATALOG } from '@genfeedai/contracts/constants/preset-catalog.constant';
import { STUDIO_SYSTEM_PRESETS } from '@genfeedai/contracts/constants/studio-system-presets.constant';
import {
  describePreset,
  listPresetSummaries,
  PresetNotFoundError,
  PresetSlotsError,
} from '@mcp/tools/preset-catalog.util';
import { presetToolSchemas } from '@mcp/tools/presets.schemas';
import { describe, expect, it } from 'vitest';

const [cinematic] = CINEMATIC_SHORTS;
const [banner] = STUDIO_SYSTEM_PRESETS.filter(
  (preset) => preset.key === 'studio-banner',
);

const rows = [
  {
    attributes: {
      category: 'image',
      description: banner.description,
      key: banner.key,
      label: banner.label,
      ...banner.values,
    },
    id: 'row-1',
  },
  {
    attributes: {
      category: 'video',
      cinematicShort: cinematic,
      description: cinematic.description,
      key: cinematic.key,
      label: cinematic.label,
    },
    id: 'row-2',
  },
  { attributes: { category: 'image', key: 'no-label' }, id: 'row-3' },
];

describe('describePreset precedence', () => {
  const platform = {
    attributes: { category: 'image', key: 'shared', label: 'Platform' },
  };
  const organization = {
    attributes: {
      category: 'image',
      key: 'shared',
      label: 'Organization',
      organizationId: 'org-1',
    },
  };

  it.each([
    ['platform first', [platform, organization]],
    ['organization first', [organization, platform]],
  ])(
    'prefers the organization preset for a shared key (%s)',
    (_name, candidates) => {
      expect(describePreset(candidates, { key: 'shared' })).toMatchObject({
        label: 'Organization',
      });
    },
  );
});

describe('listPresetSummaries with an organization override', () => {
  const platform = {
    attributes: {
      category: 'image',
      description: 'Platform banner',
      key: 'shared',
      label: 'Platform',
    },
  };
  const organization = {
    attributes: {
      category: 'video',
      description: 'Organization reel',
      key: 'shared',
      label: 'Organization',
      organizationId: 'org-1',
    },
  };
  const keys = (filter: { kind?: 'image' | 'video'; search?: string }) =>
    listPresetSummaries([platform, organization], filter)
      .filter((preset) => preset.key === 'shared')
      .map((preset) => [preset.kind, preset.label]);

  it.each([
    ['platform first', [platform, organization]],
    ['organization first', [organization, platform]],
  ])('lists one entry per key, the override (%s)', (_name, candidates) => {
    expect(
      listPresetSummaries(candidates, {})
        .filter((preset) => preset.key === 'shared')
        .map((preset) => [preset.kind, preset.label]),
    ).toEqual([['video', 'Organization']]);
  });

  it('filters by the override kind, not the platform kind', () => {
    expect(keys({ kind: 'video' })).toEqual([['video', 'Organization']]);
    expect(keys({ kind: 'image' })).toEqual([]);
  });

  it('searches the override wording, not the platform wording', () => {
    expect(keys({ search: 'reel' })).toEqual([['video', 'Organization']]);
    expect(keys({ search: 'banner' })).toEqual([]);
  });

  it('advertises the same preset that get_preset retrieves', () => {
    const [advertised] = listPresetSummaries([platform, organization], {
      search: 'reel',
    });

    expect(
      describePreset([platform, organization], { key: 'shared' }),
    ).toMatchObject({
      key: advertised?.key,
      kind: advertised?.kind,
      label: advertised?.label,
    });
  });
});

describe('listPresetSummaries', () => {
  it('accepts catalog filters and rejects the editor-only storyboard kind', () => {
    const schema = presetToolSchemas.get_presets;
    expect(schema.parse({ kind: 'video' })).toEqual({ kind: 'video' });
    expect(schema.safeParse({ kind: 'storyboard' }).success).toBe(false);
  });

  it('lists and resolves exactly the seeded evergreen preset keys', () => {
    const seeded = PRESET_CATALOG.map(({ key, label, type, values }) => ({
      attributes: { category: type, key, label, ...values },
    }));
    const listed = listPresetSummaries(seeded, {});
    expect(listed.map(({ key }) => key)).toEqual(
      PRESET_CATALOG.map(({ key }) => key),
    );
    for (const { key, kind } of listed) {
      expect(describePreset(seeded, { key })).toMatchObject({ key, kind });
    }
  });

  it('lists only valid presets returned by the API', () => {
    expect(
      listPresetSummaries(rows, {}).map((preset) => [preset.kind, preset.key]),
    ).toEqual([
      ['image', 'studio-banner'],
      ['cinematic-short', 'cinematic-anime-short'],
    ]);
  });

  it('filters by kind and by search text', () => {
    expect(
      listPresetSummaries(rows, { kind: 'image' }).map((p) => p.key),
    ).toEqual(['studio-banner']);
    expect(
      listPresetSummaries(rows, { search: 'BANNER' }).map((p) => p.key),
    ).toEqual(['studio-banner']);
  });
});

describe('describePreset', () => {
  it('returns the slot schema and an example for a cinematic short', () => {
    const detail = describePreset(rows, { key: cinematic.key });
    expect(detail).toMatchObject({
      example: cinematic.example,
      kind: 'cinematic-short',
      qaPassLimit: 2,
    });
    expect(detail).not.toHaveProperty('compiled');
    expect(JSON.stringify(detail.slotSchema)).toContain('titleText');
  });

  it('compiles the plan when slots are passed', () => {
    const detail = describePreset(rows, {
      brandName: 'Genfeed',
      key: cinematic.key,
      slots: cinematic.example,
    });
    expect(detail.compiled).toMatchObject({
      fps: 24,
      frameCount: 1440,
      runtimeSeconds: 60,
    });
  });

  it('reads an image preset by key', () => {
    expect(describePreset(rows, { key: 'studio-banner' })).toMatchObject({
      kind: 'image',
      values: { aspectRatio: '21:9' },
    });
  });

  it('does not invent editor starters when the caller has no catalog rows', () => {
    expect(listPresetSummaries([], {})).toEqual([]);
    expect(() => describePreset([], { key: 'productLaunch' })).toThrow(
      PresetNotFoundError,
    );
  });

  it('rejects an unknown key, invalid slots, and slots on other kinds', () => {
    expect(() => describePreset(rows, { key: 'nope' })).toThrow(
      PresetNotFoundError,
    );
    expect(() =>
      describePreset(rows, { key: cinematic.key, slots: { subject: 'x' } }),
    ).toThrow(PresetSlotsError);
    expect(() =>
      describePreset(rows, { key: 'studio-banner', slots: {} }),
    ).toThrow(PresetSlotsError);
  });
});
