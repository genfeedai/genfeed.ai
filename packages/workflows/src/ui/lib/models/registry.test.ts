import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIPSYNC_MODEL,
  getLipSyncModelLabel,
  LIPSYNC_MODELS,
  lipSyncModelSupportsImage,
} from './registry';

describe('lip sync model registry', () => {
  it('registers the default model', () => {
    expect(LIPSYNC_MODELS.some((m) => m.value === DEFAULT_LIPSYNC_MODEL)).toBe(
      true,
    );
  });

  it('returns the configured label and falls back to the raw id', () => {
    expect(getLipSyncModelLabel('sync/lipsync-2')).toBe('Sync Labs (Video)');
    expect(
      getLipSyncModelLabel(
        'mystery' as Parameters<typeof getLipSyncModelLabel>[0],
      ),
    ).toBe('mystery');
  });
});

describe('lipSyncModelSupportsImage', () => {
  it('reflects the supportsImage flag', () => {
    expect(lipSyncModelSupportsImage('heygen/avatar')).toBe(true);
    expect(lipSyncModelSupportsImage('sync/lipsync-2')).toBe(false);
  });

  it('defaults to false for unknown models', () => {
    expect(
      lipSyncModelSupportsImage(
        'mystery' as Parameters<typeof lipSyncModelSupportsImage>[0],
      ),
    ).toBe(false);
  });
});
