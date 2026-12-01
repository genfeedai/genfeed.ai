import { beforeEach, describe, expect, it, vi } from 'vitest';

const loadCreatorBaselines = vi.hoisted(() => vi.fn());
vi.mock('~services/outlier-baseline.service', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('~services/outlier-baseline.service')
  >()),
  loadCreatorBaselines,
}));

import { handleOutlierBaselineMessage } from '~services/outlier-baseline-message';

function ask(request: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve) => {
    handleOutlierBaselineMessage(request, resolve);
  });
}

describe('handleOutlierBaselineMessage', () => {
  beforeEach(() => {
    loadCreatorBaselines.mockReset();
  });

  it('answers with the baselines of the named creators', async () => {
    loadCreatorBaselines.mockResolvedValue([{ handle: 'creator' }]);

    await expect(
      ask({ handles: ['creator'], platform: 'instagram' }),
    ).resolves.toEqual({ data: [{ handle: 'creator' }], success: true });
    expect(loadCreatorBaselines).toHaveBeenCalledWith('instagram', ['creator']);
  });

  it.each([
    ['an unlisted platform', { handles: ['creator'], platform: 'youtube' }],
    ['no handles list', { platform: 'instagram' }],
    ['an empty handle', { handles: [''], platform: 'tiktok' }],
    ['a non-string handle', { handles: [7], platform: 'tiktok' }],
    [
      'more than 50 handles',
      {
        handles: Array.from({ length: 51 }, (_, index) => `c${index}`),
        platform: 'tiktok',
      },
    ],
  ])('refuses %s without a lookup', async (_name, request) => {
    await expect(ask(request)).resolves.toEqual({
      error: 'Invalid baseline request.',
      success: false,
    });
    expect(loadCreatorBaselines).not.toHaveBeenCalled();
  });

  it('reports a failed lookup', async () => {
    loadCreatorBaselines.mockRejectedValue(new Error('Sign in to Genfeed'));

    await expect(
      ask({ handles: ['creator'], platform: 'instagram' }),
    ).resolves.toEqual({ error: 'Sign in to Genfeed', success: false });
  });
});
