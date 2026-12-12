import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchProfileClaimable } from './profile-claim';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://api.genfeed.ai/v1' },
}));

describe('fetchProfileClaimable', () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('reads the answer and keeps it as long as the page', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: { isClaimable: true } })),
    );

    await expect(fetchProfileClaimable('brand-1')).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.genfeed.ai/v1/public/brands/brand-1/claim',
      { next: { revalidate: 300 } },
    );
  });

  it('reads an error answer or a failed call as not claimable', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await expect(fetchProfileClaimable('brand-1')).resolves.toBe(false);

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(fetchProfileClaimable('brand-1')).resolves.toBe(false);
  });
});
