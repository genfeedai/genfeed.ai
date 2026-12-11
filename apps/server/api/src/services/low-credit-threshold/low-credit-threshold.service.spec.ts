import { readIsNeverPaid } from '@api/collections/credits/services/never-paid-state.util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LowCreditThresholdService } from './low-credit-threshold.service';

vi.mock('@api/collections/credits/services/never-paid-state.util', () => ({
  readIsNeverPaid: vi.fn(),
}));

function build(options: {
  defaultImageCredits?: number | null;
  latestPaidGrantCredits?: number | null;
  neverPaid?: boolean;
}) {
  const getLatestPaidGrantCredits = vi
    .fn()
    .mockResolvedValue(options.latestPaidGrantCredits ?? null);
  const getDefaultImageCredits = vi
    .fn()
    .mockResolvedValue(
      options.defaultImageCredits === undefined
        ? 8
        : options.defaultImageCredits,
    );
  const settingsFindFirst = vi
    .fn()
    .mockResolvedValue({ defaultImageModel: 'org-image-model' });
  vi.mocked(readIsNeverPaid).mockResolvedValue(options.neverPaid ?? false);
  const service = new LowCreditThresholdService(
    { organizationSetting: { findFirst: settingsFindFirst } } as never,
    { getDefaultImageCredits } as never,
    { getLatestPaidGrantCredits } as never,
  );
  return { getDefaultImageCredits, getLatestPaidGrantCredits, service };
}

describe('LowCreditThresholdService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses 10% of the latest paid grant for a paying organization', async () => {
    const { getDefaultImageCredits, service } = build({
      latestPaidGrantCredits: 5_000,
    });

    await expect(service.resolve('org-1')).resolves.toEqual({
      isNeverPaid: false,
      threshold: 500,
    });
    expect(getDefaultImageCredits).toHaveBeenCalledWith(
      'org-1',
      'org-image-model',
    );
  });

  it('never drops a paying organization below one default image', async () => {
    const { service } = build({
      defaultImageCredits: 40,
      latestPaidGrantCredits: 100,
    });

    await expect(service.resolve('org-1')).resolves.toMatchObject({
      threshold: 40,
    });
  });

  it('uses one default image for a never-paid organization', async () => {
    const { getLatestPaidGrantCredits, service } = build({ neverPaid: true });

    await expect(service.resolve('org-1')).resolves.toEqual({
      isNeverPaid: true,
      threshold: 8,
    });
    expect(getLatestPaidGrantCredits).not.toHaveBeenCalled();
  });

  it('reports no threshold when neither a price nor a paid grant is known', async () => {
    const { service } = build({ defaultImageCredits: null });

    await expect(service.resolve('org-1')).resolves.toMatchObject({
      threshold: null,
    });
  });
});
