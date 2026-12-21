import type { ConditionalCredentialWriter } from '@api/collections/credentials/credentials.port';
import {
  SERVER_TOKENS,
  type ServerCredentialStore,
} from '@api/server.dependencies';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, type TestingModule } from '@nestjs/testing';
import { type AxiosResponse, isAxiosError } from 'axios';
import { of, throwError } from 'rxjs';
import type { Mocked } from 'vitest';

vi.mock('@libs/utils/caller/caller.util', () => ({
  CallerUtil: { getCallerName: vi.fn().mockReturnValue('testMethod') },
}));

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((value: string) => `decrypted-${value}`) },
}));

import { GoogleAdsService } from './google-ads.service';

const accessToken = 'token-abc';
const customerId = '123-456-789';
const cleanCustomerId = '123456789';

/** Wraps data in Observable-like format expected by firstValueFrom */
const makeHttpResponse = <T>(data: T) => of({ data } as AxiosResponse<T>);

describe('GoogleAdsService', () => {
  let service: GoogleAdsService;
  let httpService: Mocked<HttpService>;
  let loggerService: Mocked<LoggerService>;

  beforeEach(async () => {
    const credentialsMock = {
      findAll: vi.fn(),
      findBrandAccounts: vi.fn(),
      findConnectedAccounts: vi.fn(),
      findOne: vi.fn(),
      mergeWarmupSignals: vi.fn(),
      patch: vi.fn(),
      patchIfUnchanged: vi.fn().mockResolvedValue(true),
      // Multi-account resolution routes through `resolveBrandAccount`; the double
      // answers with whatever `findOne` is primed to return so the existing
      // single-account cases keep describing one connected account.
      resolveBrandAccount: vi.fn(),
    } satisfies ServerCredentialStore & ConditionalCredentialWriter;
    credentialsMock.resolveBrandAccount.mockImplementation(
      (options: { credentialId?: string | null }) =>
        credentialsMock.findOne(options),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GoogleAdsService,
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn().mockReturnValue('dev-token-xyz'),
          },
        },
        {
          provide: SERVER_TOKENS.credentials,
          useValue: credentialsMock,
        },
        {
          provide: HttpService,
          useValue: {
            get: vi.fn(),
            post: vi.fn(),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get(GoogleAdsService);
    httpService = module.get(HttpService);
    loggerService = module.get(LoggerService);

    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      callback: TimerHandler,
    ) => {
      if (typeof callback === 'function') {
        callback();
      }

      return 0 as unknown as ReturnType<typeof globalThis.setTimeout>;
    }) as unknown as typeof globalThis.setTimeout);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('refreshToken', () => {
    const credential = { id: 'cred-1', refreshToken: 'enc-refresh' };

    // The unit setup mocks axios wholesale, so errors are plain objects with
    // the same shape the real AxiosError has.
    beforeEach(() => {
      vi.mocked(isAxiosError).mockImplementation(
        (value: unknown): value is never =>
          (value as { isAxiosError?: boolean } | null)?.isAxiosError === true,
      );
    });

    function tokenEndpointError(status: number, error: string): Error {
      return Object.assign(new Error(`Request failed with status ${status}`), {
        isAxiosError: true,
        response: { data: { error }, status },
      });
    }

    function primeCredential(): Mocked<
      ServerCredentialStore & ConditionalCredentialWriter
    > {
      const store = (
        service as unknown as {
          credentialsService: Mocked<
            ServerCredentialStore & ConditionalCredentialWriter
          >;
        }
      ).credentialsService;
      store.resolveBrandAccount.mockResolvedValue({
        ...credential,
        updatedAt: new Date('2026-12-01T00:00:00Z'),
      } as never);
      return store;
    }

    it('stores the new access token and keeps the account connected', async () => {
      const store = primeCredential();
      httpService.post.mockReturnValue(
        makeHttpResponse({ access_token: 'fresh', expires_in: 3600 }),
      );

      await service.refreshToken('org-1', 'brand-1', 'cred-1');

      expect(store.patch).toHaveBeenCalledWith(
        'cred-1',
        expect.objectContaining({ accessToken: 'fresh', isConnected: true }),
      );
    });

    it('disconnects the account when Google rejects the grant', async () => {
      const store = primeCredential();
      httpService.post.mockReturnValue(
        throwError(() => tokenEndpointError(400, 'invalid_grant')),
      );

      await expect(
        service.refreshToken('org-1', 'brand-1', 'cred-1'),
      ).rejects.toThrow();

      expect(store.patchIfUnchanged).toHaveBeenCalledWith(
        'cred-1',
        'org-1',
        expect.any(Date),
        { isConnected: false },
      );
    });

    it('reuses a peer-refreshed credential instead of disconnecting on invalid_grant', async () => {
      const store = primeCredential();
      const peerRefreshed = {
        ...credential,
        accessToken: 'fresh-peer-token',
        refreshToken: 'enc-peer-refresh',
        updatedAt: new Date('2026-12-01T00:01:00Z'),
      };
      store.resolveBrandAccount
        .mockResolvedValueOnce({
          ...credential,
          updatedAt: new Date('2026-12-01T00:00:00Z'),
        } as never)
        .mockResolvedValue(peerRefreshed as never);
      httpService.post.mockReturnValue(
        throwError(() => tokenEndpointError(400, 'invalid_grant')),
      );

      const result = await service.refreshToken('org-1', 'brand-1', 'cred-1');

      expect(result).toEqual(peerRefreshed);
      expect(store.patchIfUnchanged).not.toHaveBeenCalled();
    });

    it('warns, and reports no error, when Google cannot be reached', async () => {
      primeCredential();
      httpService.post.mockReturnValue(
        throwError(
          () =>
            new AggregateError([
              Object.assign(new Error('connect ETIMEDOUT'), {
                code: 'ETIMEDOUT',
              }),
              Object.assign(new Error('connect ENETUNREACH'), {
                code: 'ENETUNREACH',
              }),
            ]),
        ),
      );

      await expect(
        service.refreshToken('org-1', 'brand-1', 'cred-1'),
      ).rejects.toThrow();

      expect(loggerService.error).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalled();
    });

    it('still reports a failure that is not a connect failure', async () => {
      primeCredential();
      httpService.post.mockReturnValue(
        throwError(() => tokenEndpointError(503, 'backend_error')),
      );

      await expect(
        service.refreshToken('org-1', 'brand-1', 'cred-1'),
      ).rejects.toThrow();

      expect(loggerService.error).toHaveBeenCalled();
    });

    it.each([
      ['a server error', () => tokenEndpointError(503, 'backend_error')],
      ['an app config error', () => tokenEndpointError(401, 'invalid_client')],
      ['a network failure', () => new Error('socket hang up')],
    ])('keeps the account connected on %s', async (_label, makeError) => {
      const store = primeCredential();
      httpService.post.mockReturnValue(throwError(makeError));

      await expect(
        service.refreshToken('org-1', 'brand-1', 'cred-1'),
      ).rejects.toThrow();

      expect(store.patch).not.toHaveBeenCalled();
    });
  });

  describe('listAccessibleCustomers', () => {
    it('should return customer list with details', async () => {
      // First call: listAccessibleCustomers endpoint
      httpService.get.mockReturnValue(
        makeHttpResponse({ resourceNames: ['customers/111', 'customers/222'] }),
      );

      // Two searchStream calls for individual customer details
      httpService.post
        .mockReturnValueOnce(
          makeHttpResponse([
            {
              results: [
                {
                  customer: {
                    currencyCode: 'USD',
                    descriptiveName: 'Acme Corp',
                    id: '111',
                    manager: false,
                    timeZone: 'America/New_York',
                  },
                },
              ],
            },
          ]),
        )
        .mockReturnValueOnce(
          makeHttpResponse([
            {
              results: [
                {
                  customer: {
                    currencyCode: 'EUR',
                    descriptiveName: 'Widgets Ltd',
                    id: '222',
                    manager: true,
                    timeZone: 'Europe/London',
                  },
                },
              ],
            },
          ]),
        );

      const result = await service.listAccessibleCustomers(accessToken);

      expect(httpService.get).toHaveBeenCalledWith(
        'https://googleads.googleapis.com/v25/customers:listAccessibleCustomers',
        expect.any(Object),
      );
      expect(httpService.post).toHaveBeenCalledWith(
        'https://googleads.googleapis.com/v25/customers/111/googleAds:searchStream',
        expect.any(Object),
        expect.any(Object),
      );
      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        currencyCode: 'USD',
        descriptiveName: 'Acme Corp',
        id: '111',
        isManager: false,
      });
    });

    it('should skip a customer and log warn if detail lookup fails', async () => {
      httpService.get.mockReturnValue(
        makeHttpResponse({ resourceNames: ['customers/999'] }),
      );
      httpService.post.mockReturnValue(
        throwError(() => new Error('access denied')),
      );

      const result = await service.listAccessibleCustomers(accessToken);

      expect(result).toHaveLength(0);
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('999'),
      );
    });

    const listingRefusal = (authenticationError: string) =>
      Object.assign(new Error('Request failed with status code 401'), {
        isAxiosError: true,
        response: {
          data: {
            error: {
              code: 401,
              details: [
                {
                  '@type':
                    'type.googleapis.com/google.ads.googleads.v25.errors.GoogleAdsFailure',
                  errors: [{ errorCode: { authenticationError } }],
                },
              ],
              status: 'UNAUTHENTICATED',
            },
          },
          status: 401,
        },
      });

    it('returns no account, and reports no error, for a login with no Google Ads account', async () => {
      vi.mocked(isAxiosError).mockReturnValue(true);
      httpService.get.mockReturnValue(
        throwError(() => listingRefusal('NOT_ADS_USER')),
      );

      await expect(
        service.listAccessibleCustomers(accessToken),
      ).resolves.toEqual([]);
      expect(loggerService.error).not.toHaveBeenCalled();
    });

    it('still reports any other refused login', async () => {
      vi.mocked(isAxiosError).mockReturnValue(true);
      const refusal = listingRefusal('OAUTH_TOKEN_REVOKED');
      httpService.get.mockReturnValue(throwError(() => refusal));

      await expect(service.listAccessibleCustomers(accessToken)).rejects.toBe(
        refusal,
      );
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('should throw and log error when the listing call fails', async () => {
      httpService.get.mockReturnValue(
        throwError(() =>
          Object.assign(new Error('network'), { response: { status: 500 } }),
        ),
      );

      await expect(
        service.listAccessibleCustomers(accessToken),
      ).rejects.toThrow();
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('listCampaigns', () => {
    const campaignRow = {
      campaign: {
        advertisingChannelType: 'SEARCH',
        endDateTime: '2026-12-31 23:59:59',
        id: 'camp-1',
        name: 'My Campaign',
        startDateTime: '2026-01-01 00:00:00',
        status: 'ENABLED',
      },
      campaignBudget: { amountMicros: '5000000' },
      customer: { timeZone: 'America/New_York' },
    };

    it('should return mapped campaigns', async () => {
      httpService.post.mockReturnValue(
        makeHttpResponse([{ results: [campaignRow] }]),
      );

      const result = await service.listCampaigns(accessToken, customerId);

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        budgetAmountMicros: '5000000',
        endDate: '2027-01-01T04:59:59.000Z',
        id: 'camp-1',
        name: 'My Campaign',
        startDate: '2026-01-01T05:00:00.000Z',
        status: 'ENABLED',
      });

      const queryArg = (httpService.post.mock.calls[0][1] as { query: string })
        .query;
      expect(queryArg).toContain('campaign.start_date_time');
      expect(queryArg).toContain('campaign.end_date_time');
      expect(queryArg).not.toMatch(/campaign\.start_date(?:\s|,)/);
      expect(queryArg).not.toMatch(/campaign\.end_date(?:\s|,)/);
    });

    it('should include status filter in query when params.status is set', async () => {
      httpService.post.mockReturnValue(makeHttpResponse([{ results: [] }]));

      await service.listCampaigns(accessToken, customerId, {
        status: 'PAUSED',
      });

      const queryArg = (httpService.post.mock.calls[0][1] as { query: string })
        .query;
      expect(queryArg).toContain("campaign.status = 'PAUSED'");
    });

    it('should throw and log when API call fails', async () => {
      httpService.post.mockReturnValue(
        throwError(() => new Error('API error')),
      );

      await expect(
        service.listCampaigns(accessToken, customerId),
      ).rejects.toThrow('API error');
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('getCampaign', () => {
    it('should return null when no results are returned', async () => {
      httpService.post.mockReturnValue(makeHttpResponse([{ results: [] }]));

      const result = await service.getCampaign(
        accessToken,
        customerId,
        'camp-1',
      );

      expect(result).toBeNull();
    });

    it('should return a campaign when found', async () => {
      httpService.post.mockReturnValue(
        makeHttpResponse([
          {
            results: [
              {
                campaign: {
                  advertisingChannelType: 'DISPLAY',
                  endDateTime: '2026-12-31 23:59:59',
                  id: 'camp-1',
                  name: 'Test',
                  startDateTime: '2026-01-01 00:00:00',
                  status: 'ENABLED',
                },
                customer: { timeZone: 'America/New_York' },
              },
            ],
          },
        ]),
      );

      const result = await service.getCampaign(
        accessToken,
        customerId,
        'camp-1',
      );

      expect(result).toMatchObject({
        endDate: '2027-01-01T04:59:59.000Z',
        id: 'camp-1',
        name: 'Test',
        startDate: '2026-01-01T05:00:00.000Z',
      });

      const queryArg = (httpService.post.mock.calls[0][1] as { query: string })
        .query;
      expect(queryArg).toContain('campaign.start_date_time');
      expect(queryArg).toContain('campaign.end_date_time');
    });
  });

  describe('updateCampaign', () => {
    it('changes nothing when the campaign has no budget to update', async () => {
      httpService.post.mockReturnValue(makeHttpResponse([{ results: [] }]));

      await expect(
        service.updateCampaign(accessToken, customerId, 'camp-42', {
          dailyBudget: 20,
          name: 'Renamed',
        }),
      ).rejects.toThrow('returned no budget for this campaign');

      const urls = httpService.post.mock.calls.map(([url]) => String(url));
      expect(urls.filter((url) => url.includes('mutate'))).toEqual([]);
    });
  });

  describe('pauseCampaign', () => {
    it('should call updateCampaign with PAUSED status', async () => {
      const updateSpy = vi.spyOn(service, 'updateCampaign').mockResolvedValue();

      await service.pauseCampaign(accessToken, customerId, 'camp-42');

      expect(updateSpy).toHaveBeenCalledWith(
        accessToken,
        customerId,
        'camp-42',
        { status: 'PAUSED' },
        undefined,
      );
    });
  });

  describe('getCampaignMetrics', () => {
    it('should return mapped metrics rows', async () => {
      httpService.post.mockReturnValue(
        makeHttpResponse([
          {
            results: [
              {
                campaign: { id: 'camp-1', name: 'Campaign One' },
                metrics: {
                  averageCpc: 0.5,
                  averageCpm: 2.0,
                  clicks: '100',
                  conversions: 10,
                  conversionsValue: 500,
                  costMicros: '1000000',
                  ctr: 0.05,
                  impressions: '2000',
                },
              },
            ],
          },
        ]),
      );

      const result = await service.getCampaignMetrics(
        accessToken,
        customerId,
        'camp-1',
      );

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        campaignId: 'camp-1',
        clicks: 100,
        costMicros: 1000000,
        impressions: 2000,
      });
    });

    it('should include segment date when segmentByDate is true', async () => {
      httpService.post.mockReturnValue(makeHttpResponse([{ results: [] }]));

      await service.getCampaignMetrics(accessToken, customerId, 'camp-1', {
        segmentByDate: true,
      });

      const queryArg = (httpService.post.mock.calls[0][1] as { query: string })
        .query;
      expect(queryArg).toContain('segments.date');
    });
  });

  describe('listAdGroups', () => {
    it('should filter by campaignId when provided', async () => {
      httpService.post.mockReturnValue(makeHttpResponse([{ results: [] }]));

      await service.listAdGroups(accessToken, customerId, 'camp-99');

      const queryArg = (httpService.post.mock.calls[0][1] as { query: string })
        .query;
      expect(queryArg).toContain('campaign.id = camp-99');
    });

    it('should return mapped ad groups', async () => {
      httpService.post.mockReturnValue(
        makeHttpResponse([
          {
            results: [
              {
                adGroup: {
                  campaign: `customers/${cleanCustomerId}/campaigns/camp-1`,
                  cpcBidMicros: '500000',
                  id: 'ag-1',
                  name: 'Ad Group One',
                  status: 'ENABLED',
                },
              },
            ],
          },
        ]),
      );

      const result = await service.listAdGroups(accessToken, customerId);

      expect(result[0]).toMatchObject({
        cpcBidMicros: '500000',
        id: 'ag-1',
        name: 'Ad Group One',
        status: 'ENABLED',
      });
      expect(result[0]?.campaignId).toBe('camp-1');
    });
  });

  describe('getKeywordPerformance', () => {
    it('should return mapped keyword rows', async () => {
      httpService.post.mockReturnValue(
        makeHttpResponse([
          {
            results: [
              {
                adGroupCriterion: {
                  keyword: { matchType: 'BROAD', text: 'buy shoes' },
                  qualityInfo: { qualityScore: 8 },
                },
                metrics: {
                  averageCpc: 0.75,
                  clicks: '300',
                  conversions: 20,
                  costMicros: '225000',
                  ctr: 0.15,
                  impressions: '2000',
                },
              },
            ],
          },
        ]),
      );

      const result = await service.getKeywordPerformance(
        accessToken,
        customerId,
      );

      expect(result[0]).toMatchObject({
        clicks: 300,
        keywordText: 'buy shoes',
        matchType: 'BROAD',
        qualityScore: 8,
      });
    });
  });
});
