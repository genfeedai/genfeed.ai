import { ModelProvider, SystemModelPinStatus } from '@genfeedai/contracts';
import { SYSTEM_PINNED_MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  buildUnregisteredPinnedModels,
  isUnregisteredModel,
  matchesSystemUseFilter,
} from './system-use.helper';

describe('buildUnregisteredPinnedModels', () => {
  it('returns a read-only row for each pinned key the registry lacks', () => {
    const registryKeys = new Set(
      SYSTEM_PINNED_MODEL_KEYS.filter((key) => key !== 'kling-v2'),
    );

    const rows = buildUnregisteredPinnedModels(registryKeys);

    expect(rows.map((row) => row.key)).toEqual(['kling-v2']);
    expect(rows[0].label).toBe('Kling v2');
    expect(isUnregisteredModel(rows[0])).toBe(true);
  });

  it('carries the provider only where the route maps to one', () => {
    const rows = buildUnregisteredPinnedModels(new Set());
    const geminiImage = rows.find(
      (row) => row.key === 'gemini-3.1-flash-image',
    );
    const kling = rows.find((row) => row.key === 'kling-v2');

    expect(geminiImage?.provider).toBe(ModelProvider.GOOGLE);
    expect(kling?.provider).toBeUndefined();
  });

  it('does not treat a registry row as unregistered', () => {
    expect(isUnregisteredModel({ id: 'abc123' } as IModel)).toBe(false);
  });
});

describe('matchesSystemUseFilter', () => {
  it('passes every model when nothing is selected', () => {
    expect(matchesSystemUseFilter('any/model', [])).toBe(true);
  });

  it('matches a pinned model by its most urgent status', () => {
    expect(
      matchesSystemUseFilter('google/imagen-4', [SystemModelPinStatus.UPGRADE]),
    ).toBe(true);
    expect(
      matchesSystemUseFilter('google/imagen-4', [SystemModelPinStatus.CURRENT]),
    ).toBe(false);
  });

  it('matches a model the system does not pin only with none', () => {
    expect(
      matchesSystemUseFilter('any/model', [SystemModelPinStatus.UPGRADE]),
    ).toBe(false);
    expect(matchesSystemUseFilter('any/model', ['none'])).toBe(true);
  });
});
