import { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { BadGatewayException } from '@nestjs/common';
import { of, throwError } from 'rxjs';

interface FakeRequest {
  headers: Record<string, string>;
  url: URL;
}

/** A LinkedIn that serves ad accounts two at a time, by cursor. */
function createLinkedIn(accounts: unknown[], isStuck = false) {
  const requests: FakeRequest[] = [];
  const http = {
    get: (rawUrl: string, config: { headers: Record<string, string> }) => {
      const url = new URL(rawUrl);
      requests.push({ headers: config.headers, url });
      const start = Number(url.searchParams.get('pageToken') ?? '0');
      const end = start + 2;
      return of({
        data: {
          elements: accounts.slice(start, end),
          metadata:
            isStuck || end < accounts.length
              ? { nextPageToken: isStuck ? '1' : String(end) }
              : {},
        },
      });
    },
  } as unknown as HttpService;
  return { http, requests };
}

const logger = createMockLogger();

describe('LinkedInAdsService', () => {
  it('reads ad accounts past the first page', async () => {
    const { http, requests } = createLinkedIn([
      { currency: 'USD', id: 3, name: 'Three', status: 'ACTIVE' },
      { currency: 'EUR', id: 1, name: 'One', status: 'DRAFT' },
      { id: 2 },
    ]);

    const accounts = await new LinkedInAdsService(http, logger).getAdAccounts(
      'token',
    );

    expect(accounts).toEqual([
      { currency: 'USD', id: '3', name: 'Three', status: 'ACTIVE' },
      { currency: 'EUR', id: '1', name: 'One', status: 'DRAFT' },
      { currency: '', id: '2', name: '', status: '' },
    ]);
    expect(requests).toHaveLength(2);
    expect(requests[0]?.url.pathname).toBe('/rest/adAccounts');
    expect(requests[0]?.url.searchParams.get('q')).toBe('search');
    expect(requests[0]?.headers).toMatchObject({
      Authorization: 'Bearer token',
      'X-Restli-Protocol-Version': '2.0.0',
    });
    expect(requests[0]?.headers['Linkedin-Version']).toMatch(/^\d{6}$/);
  });

  it('stops when LinkedIn repeats a page token', async () => {
    const { http } = createLinkedIn([{ id: 1 }], true);

    await expect(
      new LinkedInAdsService(http, logger).getAdAccounts('token'),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('passes a provider failure on to the caller', async () => {
    const failure = new Error('refused');
    const http = {
      get: () => throwError(() => failure),
    } as unknown as HttpService;

    await expect(
      new LinkedInAdsService(http, logger).getAdAccounts('token'),
    ).rejects.toBe(failure);
  });
});
