import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NODE_DEFINITIONS } from '../types/nodes/registry';
import * as presets from './generated/preset-catalog';
import { UNIFIED_MODEL_CATALOG } from './model-catalog.constant';
import { MODEL_KEYS } from './model-keys.constant';
import { SYSTEM_MODEL_PINS } from './system-model-pins.constant';
import { WORKFLOW_CATALOG_DATA } from './workflow-catalog.generated';

const catalog = new Map(UNIFIED_MODEL_CATALOG.map((row) => [row.key, row]));
const active = UNIFIED_MODEL_CATALOG.filter(
  (row) => row.isActive && row.isPublic && row.lifecycle !== 'RETIRED',
);
const retired = new Set(
  UNIFIED_MODEL_CATALOG.filter((row) => row.lifecycle === 'RETIRED').map(
    (row) => row.key,
  ),
);
function checkChoices(value: unknown, location: string, invalid: string[]) {
  if (!value || typeof value !== 'object') return;
  for (const [field, item] of Object.entries(value)) {
    if (
      /^(?:model|modelKey|defaultModel|allowedModels|fallbackModel|imageModel|videoModel)$/.test(
        field,
      )
    ) {
      for (const key of Array.isArray(item) ? item : [item]) {
        if (
          typeof key === 'string' &&
          (retired.has(key) ||
            [...retired].some((full) => full.endsWith(`/${key}`)))
        )
          invalid.push(`${location}.${field} ${key}`);
      }
    }
    checkChoices(item, `${location}.${field}`, invalid);
  }
}
describe('shipped model choices', () => {
  it.each([
    'apps/web/app/(protected)/[orgSlug]/[brandSlug]/settings/profile/brand-detail.tsx',
    'apps/web/src/features/brands/sidebar-panel/useBrandSidebarPanel.ts',
    'apps/web/src/components/modals/models/ModalModel.tsx',
    'packages/ui/src/components/constants/media.constant.ts',
    'apps/server/api/src/collections/elements/styles/dto/create-style.dto.ts',
    'apps/server/api/src/services/router/router.controller.ts',
  ])('uses live model examples and defaults in %s', (path) => {
    const source = readFileSync(
      new URL(`../../../../${path}`, import.meta.url),
      'utf8',
    );
    for (const [, key] of source.matchAll(/['"]([a-z0-9._/-]+)['"]/gi)) {
      expect(retired.has(key), key).toBe(false);
    }
    for (const [, name] of source.matchAll(/\bMODEL_KEYS\.(\w+)/g)) {
      const key = MODEL_KEYS[name as keyof typeof MODEL_KEYS];
      expect(retired.has(key), key).toBe(false);
    }
  });
  it('starts new language nodes on a public text model', () => {
    const data = NODE_DEFINITIONS.llm.defaultData;
    expect(
      active.filter((row) => row.category === 'text').map((row) => row.key),
    ).toContain('model' in data ? data.model : undefined);
  });
  it('keeps defaults and platform pins on active registry models', () => {
    const unavailable = SYSTEM_MODEL_PINS.filter((pin) => {
      // Client versions ship separately. Their pending upgrades report the
      // installed defaults until the client release changes them.
      if (pin.status === 'upgrade' && pin.pinnedIn.startsWith('packages/cli/'))
        return false;
      const row = catalog.get(pin.modelKey);
      return (
        row &&
        (row.lifecycle === 'RETIRED' ||
          (!row.isActive &&
            ['image', 'video', 'text'].includes(row.category) &&
            pin.status === 'current'))
      );
    }).map((pin) => `${pin.id} ${pin.modelKey}`);
    expect(unavailable).toEqual([]);
    for (const row of UNIFIED_MODEL_CATALOG.filter((row) => row.isDefault))
      expect(active).toContain(row);
  });
  it('keeps retired keys out of workflow nodes, shipped templates and preset choices', () => {
    const invalid: string[] = [];
    checkChoices(
      { presets, templates: WORKFLOW_CATALOG_DATA, nodes: NODE_DEFINITIONS },
      'shipped',
      invalid,
    );
    expect(invalid).toEqual([]);
  });
  it('retires all unavailable provider variants and keeps the served version distinct', () => {
    for (const key of [
      MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3,
      MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3_FAST,
      MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
      MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4_FAST,
      MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4_ULTRA,
      MODEL_KEYS.REPLICATE_GOOGLE_VEO_2,
      MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
      MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_FAST,
      MODEL_KEYS.REPLICATE_OPENAI_SORA_2,
      MODEL_KEYS.REPLICATE_OPENAI_SORA_2_PRO,
    ])
      expect(catalog.get(key), key).toMatchObject({
        lifecycle: 'RETIRED',
        isActive: false,
        isPublic: false,
      });
    expect(retired.has(MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1)).toBe(false);
  });
});
