import { IngredientStatus } from '@genfeedai/contracts';
import type { GenerationBrandLayerReceipt } from '@genfeedai/contracts/interfaces';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStudioBrandLayerNotice } from '@/features/studio/playground/hooks/useStudioBrandLayerNotice';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import { isAwaitingBrandedCopy } from '@/features/studio/playground/utils/studio-brand-layer';

vi.mock('next-intl', () => {
  const translate = (key: string) => key;
  return { useTranslations: () => translate };
});

const warning = vi.fn();
const notificationsService = { warning };

function job(
  id: string,
  brandLayer: Partial<GenerationBrandLayerReceipt>,
  ingredient: object = {},
): StudioPlaygroundJob {
  return {
    createdAt: 0,
    id,
    ingredient: {
      generationHarness: { brandLayer },
      id,
      status: IngredientStatus.GENERATED,
      ...ingredient,
    },
  } as unknown as StudioPlaygroundJob;
}

function renderNotice() {
  return renderHook(() => useStudioBrandLayerNotice(notificationsService))
    .result.current;
}

describe('useStudioBrandLayerNotice', () => {
  beforeEach(() => warning.mockReset());

  it('reports a new failure once and stays quiet about old ones', () => {
    const report = renderNotice();
    const old = job('old', { status: 'failed' });
    report('brand-a', [old, job('new', { status: 'pending' })]);
    expect(warning).not.toHaveBeenCalled();
    const failed = job('new', { reason: 'render_failed', status: 'failed' });
    report('brand-a', [old, failed]);
    report('brand-a', [failed, old]);
    expect(warning.mock.calls).toEqual([['renderFailed']]);
  });

  it('reports a missing logo even when the headline was applied, once per batch', () => {
    const report = renderNotice();
    report('brand-a', []);
    const layer = { reason: 'no_brand_logo', status: 'applied' } as const;
    report('brand-a', [job('one', layer), job('two', layer)]);
    expect(warning.mock.calls).toEqual([['noBrandLogo']]);
  });

  it('treats another brand’s history as old', () => {
    const report = renderNotice();
    report('brand-a', []);
    report('brand-b', [job('b', { status: 'failed' })]);
    expect(warning).not.toHaveBeenCalled();
  });
});

describe('isAwaitingBrandedCopy', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const recent = { updatedAt: '2026-12-16T11:59:00Z' };

  it('waits only for a recently finished picture with an unfinished layer', () => {
    expect(
      isAwaitingBrandedCopy(job('a', { status: 'applying' }, recent), now),
    ).toBe(true);
    expect(
      isAwaitingBrandedCopy(job('a', { status: 'applied' }, recent), now),
    ).toBe(false);
    expect(
      isAwaitingBrandedCopy(
        job(
          'a',
          { status: 'pending' },
          { ...recent, status: IngredientStatus.FAILED },
        ),
        now,
      ),
    ).toBe(false);
    expect(
      isAwaitingBrandedCopy(
        job('a', { status: 'pending' }, { updatedAt: '2026-12-16T11:50:00Z' }),
        now,
      ),
    ).toBe(false);
  });
});
