import { Platform } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCreatorBaselines,
  getCreatorBaselines,
} from '~platforms/outlier/creator-baseline-client';

const BASELINE = {
  displayName: 'Creator',
  handle: 'Creator',
  medianViews: 100_000,
  platform: Platform.INSTAGRAM,
  readAt: '2026-12-01T10:00:00.000Z',
  sampleSize: 20,
};

function reply(data: unknown) {
  vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({
    data,
    success: true,
  });
}

describe('getCreatorBaselines', () => {
  beforeEach(() => {
    clearCreatorBaselines();
    vi.mocked(chrome.runtime.sendMessage).mockReset();
  });

  it('asks once for the same creator and matches handles without case', async () => {
    reply([BASELINE]);

    const first = await getCreatorBaselines(Platform.INSTAGRAM, [
      'creator',
      'CREATOR',
    ]);
    const second = await getCreatorBaselines(Platform.INSTAGRAM, ['creator']);

    expect(first.get('creator')?.medianViews).toBe(100_000);
    expect(second.get('creator')?.medianViews).toBe(100_000);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      event: 'outlierBaselines',
      handles: ['creator'],
      platform: 'instagram',
    });
  });

  it('keeps a creator the library has no baseline for as null', async () => {
    reply([]);

    const result = await getCreatorBaselines(Platform.TIKTOK, ['unknown']);

    expect(result.get('unknown')).toBeNull();
  });

  it('gives no baseline, and does not throw, when the lookup fails', async () => {
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({
      error: 'Sign in',
      success: false,
    });

    const result = await getCreatorBaselines(Platform.INSTAGRAM, ['creator']);

    expect(result.get('creator')).toBeNull();
  });

  it('splits more than 50 creators into separate requests', async () => {
    reply([]);
    const handles = Array.from({ length: 60 }, (_, index) => `creator${index}`);

    await getCreatorBaselines(Platform.INSTAGRAM, handles);

    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(2);
  });
});
