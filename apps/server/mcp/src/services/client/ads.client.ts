import {
  AdsPlatform,
  type AdsUpdateResult,
  type UnifiedAd,
  type UnifiedAdSet,
  type UnifiedCampaign,
  type UpdateAdSetInput,
} from '@genfeedai/contracts/interfaces';
import { redactTokenShapes } from '@genfeedai/helpers/security/redact-sensitive-value.helper';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import { type BaseApiClient, readRetryAfterSeconds } from './base-api-client';
import type {
  AdsDiscoverParams,
  AdsGatewayInsightsParams,
  AdsLiveSearchParams,
  ApiError,
} from './client.types';

const CLIENT_OR_SERVER_ERROR_STATUS_PATTERN = /^[45]\d\d$/;
const WHITESPACE_RUNS_PATTERN = /\s+/g;
const SECRET_ASSIGNMENTS_PATTERN =
  /\b((?:access[_-]?token|api[_-]?key|refresh[_-]?token|client[_-]?secret|password|secret)\s*[:=]\s*)\S+/gi;
const JWTS_PATTERN =
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;

type AdsProvider = 'Google Ads' | 'LinkedIn' | 'Meta' | 'TikTok' | 'X';
type AdsErrorClass = 'auth' | 'internal' | 'provider';

const GATEWAY_PROVIDERS: Record<AdsPlatform, AdsProvider> = {
  [AdsPlatform.GOOGLE]: 'Google Ads',
  [AdsPlatform.LINKEDIN]: 'LinkedIn',
  [AdsPlatform.META]: 'Meta',
  [AdsPlatform.TIKTOK]: 'TikTok',
  [AdsPlatform.X]: 'X',
};

const ADS_READ_REFUSED_MESSAGE =
  'This connection cannot read ad accounts. Reading them needs the ads:read scope and an owner, admin or analytics role in the organization. Reconnect the Genfeed connector through the standard /mcp endpoint to grant ads:read, or ask an owner to change your role.';

/** The API's own role and scope checks, which no ad account connection fixes. */
const ACCESS_REFUSED_DETAIL =
  /^required roles:|^this api key needs the \S+ scope|^insufficient permissions$|^user is not a member of organization/i;

const NOT_CONNECTED_DETAIL =
  /credential not found|not connected|not authori[sz]ed|please connect|connect your|missing credential|\bno credential\b|\bforbidden\b/i;

const AUTH_DETAIL =
  /\b(auth(?:entication|orization)?|oauth|invalid[_-]?grant|invalid token|token expired|unauthenticated)\b/i;

const GENERIC_DETAIL =
  /^(an unexpected error occurred|an error occurred|internal server error|http exception)$/i;

const UNSAFE_DETAIL =
  /<!doctype|<html\b|<body\b|<script\b|\bat\s+\S+\s+\(|node_modules/i;

/**
 * A role or scope refusal is named as one. Missing credentials arrive as
 * 401/403 or a connect/credential detail. Other failures are labeled auth,
 * provider, or internal. Only a short sanitized API detail is appended — never
 * tokens, HTML, or stack traces.
 */
function describeAdsFailure(
  provider: AdsProvider,
  fallback: string,
  error: ApiError,
): string {
  const status = readAdsHttpStatus(error);
  const detail = readSafeAdsDetail(error);

  if (isAdsAccessRefused(detail)) {
    return ADS_READ_REFUSED_MESSAGE;
  }

  if (isAdsNotConnected(status, detail)) {
    const message = `${provider} account is not connected or not authorized.`;
    return detail ? `${message} ${detail}` : message;
  }

  const errorClass = classifyAdsError(status, detail);
  const classified = `${fallback} (${errorClass})`;
  return detail ? `${classified}: ${detail}` : classified;
}

function adsOnError(
  provider: AdsProvider,
  fallback: string,
): (error: ApiError) => never {
  return (error: ApiError) => {
    const message = describeAdsFailure(provider, fallback, error);
    const status = readAdsHttpStatus(error);
    const detail = readSafeAdsDetail(error);
    // An account that is not connected, or a role that may not read it, is the
    // caller's to fix. Carrying a 4xx status lets the tool layer log it as a
    // refusal; a bare Error was logged as a server fault.
    const isCallerFault =
      isAdsAccessRefused(detail) || isAdsNotConnected(status, detail);
    throw new McpUpstreamError(message, {
      retryAfterSeconds: readRetryAfterSeconds(error),
      status: status ?? (isCallerFault ? 403 : undefined),
    });
  };
}

function metaWriteError(error: ApiError): never {
  const detail = readSafeAdsDetail(error);
  const status = readAdsHttpStatus(error);
  const message = detail?.includes('ads_management')
    ? 'Reconnect Meta and grant ads_management to change ads.'
    : status === 403
      ? 'Meta ads changes require an owner or admin with admin scope.'
      : (detail ?? 'Meta ad change failed.');
  throw new McpUpstreamError(message, { status });
}

function isAdsAccessRefused(detail: string | undefined): boolean {
  return detail !== undefined && ACCESS_REFUSED_DETAIL.test(detail);
}

function isAdsNotConnected(
  status: number | undefined,
  detail: string | undefined,
): boolean {
  if (status === 401 || status === 403) {
    return true;
  }

  return detail !== undefined && NOT_CONNECTED_DETAIL.test(detail);
}

function classifyAdsError(
  status: number | undefined,
  detail: string | undefined,
): AdsErrorClass {
  if (detail !== undefined && AUTH_DETAIL.test(detail)) {
    return 'auth';
  }

  // No HTTP status is a client/transport failure. A bare 500 is the API's
  // redacted unexpected error. Other statuses are the provider's response.
  if (status === undefined || (status === 500 && detail === undefined)) {
    return 'internal';
  }

  return 'provider';
}

function readAdsHttpStatus(error: ApiError): number | undefined {
  const httpStatus = error.response?.status;
  if (
    typeof httpStatus === 'number' &&
    httpStatus >= 400 &&
    httpStatus <= 599
  ) {
    return httpStatus;
  }

  const coded = error.response?.data?.errors?.[0]?.status;
  if (
    typeof coded === 'string' &&
    CLIENT_OR_SERVER_ERROR_STATUS_PATTERN.test(coded)
  ) {
    return Number(coded);
  }

  return undefined;
}

function readSafeAdsDetail(error: ApiError): string | undefined {
  const raw = firstAdsDetail(error);
  if (raw === undefined || UNSAFE_DETAIL.test(raw)) {
    return undefined;
  }

  const redacted = redactTokenShapes(raw.replace(WHITESPACE_RUNS_PATTERN, ' '))
    .replace(SECRET_ASSIGNMENTS_PATTERN, '$1[redacted]')
    .replace(JWTS_PATTERN, '[redacted]')
    .trim();

  if (
    !redacted ||
    redacted.length > 240 ||
    GENERIC_DETAIL.test(redacted) ||
    UNSAFE_DETAIL.test(redacted)
  ) {
    return undefined;
  }

  return redacted;
}

function firstAdsDetail(error: ApiError): string | undefined {
  const data = error.response?.data;
  const candidates = [data?.errors?.[0]?.detail, data?.message, data?.error];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }

  return undefined;
}

/**
 * Meta Ads, Google Ads, and TikTok Ads read methods, plus the platform-generic
 * ads gateway.
 *
 * Meta/Google paths target the API's `services/*-ads/*` controllers (not
 * `integrations/*`). Those controllers live at
 * `apps/server/api/src/services/integrations/{meta,google}-ads` but are mounted
 * under `@Controller('services/meta-ads')` / `@Controller('services/google-ads')`,
 * so the proxy path segment is `services`.
 *
 * TikTok has no per-platform controller. It is served by the platform-generic
 * ads gateway at `@Controller('ads')` → `/ads/:platform/*`, which already
 * accepts `tiktok` and dispatches to `TikTokAdsAdapter`. Reusing the gateway
 * keeps one adapter contract instead of a second TikTok REST surface.
 *
 * Ad-set and ad level insights go through the gateway at `@Controller('ads')`
 * → `/ads/:platform/*` instead, because that surface is backed by the shared
 * `IAdsAdapter` contract and therefore works for every supported platform
 * rather than only the two with dedicated controllers.
 */
export class AdsClient {
  constructor(private readonly base: BaseApiClient) {}

  createMetaDraft(input: Record<string, unknown>) {
    return this.base.request(
      'creating paused Meta ads',
      async (http) =>
        this.base.unwrapData(
          await http.post('/ads/meta/library-drafts', input, {
            timeout: 180_000,
          }),
        ),
      metaWriteError,
      { hasSensitiveErrorDetails: true },
    );
  }

  updateMetaEntity(
    collection: 'campaigns' | 'adsets' | 'ads',
    id: string,
    changes: Record<string, unknown>,
  ) {
    return this.base.request(
      'editing Meta ads',
      async (http) =>
        this.base.unwrapData<
          AdsUpdateResult<
            UnifiedCampaign | UnifiedAdSet | UnifiedAd,
            UpdateAdSetInput
          >
        >(
          await http.put(
            `/ads/meta/${collection}/${encodeURIComponent(id)}`,
            changes,
          ),
        ),
      metaWriteError,
      { hasSensitiveErrorDetails: true },
    );
  }

  // ── Meta Ads ──

  listMetaAdAccounts(): Promise<unknown[]> {
    return this.base.request(
      'listing Meta ad accounts',
      async (http) =>
        this.base.unwrapList(await http.get('/services/meta-ads/accounts')),
      adsOnError('Meta', 'Failed to list Meta ad accounts'),
    );
  }

  listMetaCampaigns(
    adAccountId: string,
    status?: string,
    limit?: number,
  ): Promise<unknown[]> {
    return this.base.request(
      'listing Meta campaigns',
      async (http) =>
        this.base.unwrapList(
          await http.get('/services/meta-ads/campaigns', {
            params: { adAccountId, limit, status },
          }),
        ),
      adsOnError('Meta', 'Failed to list Meta campaigns'),
    );
  }

  getMetaCampaignInsights(
    campaignId: string,
    datePreset?: string,
    since?: string,
    until?: string,
  ): Promise<unknown> {
    return this.base.request(
      'getting Meta campaign insights',
      async (http) =>
        this.base.unwrapData(
          await http.get(
            `/services/meta-ads/campaigns/${campaignId}/insights`,
            { params: { datePreset, since, until } },
          ),
        ),
      adsOnError('Meta', 'Failed to get Meta campaign insights'),
    );
  }

  getMetaAdSetInsights(adSetId: string, datePreset?: string): Promise<unknown> {
    return this.base.request(
      'getting Meta ad set insights',
      async (http) =>
        this.base.unwrapData(
          await http.get(`/services/meta-ads/adsets/${adSetId}/insights`, {
            params: { datePreset },
          }),
        ),
      adsOnError('Meta', 'Failed to get Meta ad set insights'),
    );
  }

  getMetaAdInsights(adId: string, datePreset?: string): Promise<unknown> {
    return this.base.request(
      'getting Meta ad insights',
      async (http) =>
        this.base.unwrapData(
          await http.get(`/services/meta-ads/ads/${adId}/insights`, {
            params: { datePreset },
          }),
        ),
      adsOnError('Meta', 'Failed to get Meta ad insights'),
    );
  }

  listMetaAdCreatives(adAccountId: string, limit?: number): Promise<unknown[]> {
    return this.base.request(
      'listing Meta ad creatives',
      async (http) =>
        this.base.unwrapList(
          await http.get('/services/meta-ads/creatives', {
            params: { adAccountId, limit },
          }),
        ),
      adsOnError('Meta', 'Failed to list Meta ad creatives'),
    );
  }

  compareMetaCampaigns(
    campaignIds: string[],
    datePreset?: string,
  ): Promise<unknown> {
    return this.base.request(
      'comparing Meta campaigns',
      async (http) =>
        this.base.unwrapData(
          await http.get('/services/meta-ads/campaigns/compare', {
            params: { campaignIds: campaignIds.join(','), datePreset },
          }),
        ),
      adsOnError('Meta', 'Failed to compare Meta campaigns'),
    );
  }

  getMetaTopPerformers(
    adAccountId: string,
    metric: string,
    limit?: number,
  ): Promise<unknown[]> {
    return this.base.request(
      'getting Meta top performers',
      async (http) =>
        this.base.unwrapList(
          await http.get('/services/meta-ads/top-performers', {
            params: { adAccountId, limit, metric },
          }),
        ),
      adsOnError('Meta', 'Failed to get Meta top performers'),
    );
  }

  // ── Google Ads ──

  listGoogleAdsCustomers(): Promise<unknown[]> {
    return this.base.request(
      'listing Google Ads customers',
      async (http) =>
        this.base.unwrapList(await http.get('/services/google-ads/customers')),
      adsOnError('Google Ads', 'Failed to list Google Ads customers'),
    );
  }

  listGoogleAdsCampaigns(
    customerId: string,
    status?: string,
    limit?: number,
    loginCustomerId?: string,
  ): Promise<unknown[]> {
    return this.base.request(
      'listing Google Ads campaigns',
      async (http) =>
        this.base.unwrapList(
          await http.get('/services/google-ads/campaigns', {
            params: { customerId, limit, loginCustomerId, status },
          }),
        ),
      adsOnError('Google Ads', 'Failed to list Google Ads campaigns'),
    );
  }

  getGoogleAdsCampaignMetrics(
    customerId: string,
    campaignId: string,
    startDate?: string,
    endDate?: string,
    segmentByDate?: boolean,
    loginCustomerId?: string,
  ): Promise<unknown> {
    return this.base.request(
      'getting Google Ads campaign metrics',
      async (http) =>
        this.base.unwrapData(
          await http.get(
            `/services/google-ads/campaigns/${campaignId}/metrics`,
            {
              params: {
                customerId,
                endDate,
                loginCustomerId,
                segmentByDate,
                startDate,
              },
            },
          ),
        ),
      adsOnError('Google Ads', 'Failed to get Google Ads campaign metrics'),
    );
  }

  getGoogleAdsAdGroupInsights(
    customerId: string,
    adGroupId: string,
    startDate?: string,
    endDate?: string,
    loginCustomerId?: string,
  ): Promise<unknown> {
    return this.base.request(
      'getting Google Ads ad group insights',
      async (http) =>
        this.base.unwrapData(
          await http.get(
            `/services/google-ads/ad-groups/${adGroupId}/insights`,
            {
              params: { customerId, endDate, loginCustomerId, startDate },
            },
          ),
        ),
      adsOnError('Google Ads', 'Failed to get Google Ads ad group insights'),
    );
  }

  getGoogleAdsKeywordPerformance(
    customerId: string,
    startDate?: string,
    endDate?: string,
    limit?: number,
    loginCustomerId?: string,
  ): Promise<unknown[]> {
    return this.base.request(
      'getting Google Ads keyword performance',
      async (http) =>
        this.base.unwrapList(
          await http.get('/services/google-ads/keywords', {
            params: { customerId, endDate, limit, loginCustomerId, startDate },
          }),
        ),
      adsOnError('Google Ads', 'Failed to get Google Ads keyword performance'),
    );
  }

  getGoogleAdsSearchTerms(
    customerId: string,
    campaignId: string,
    startDate?: string,
    endDate?: string,
    limit?: number,
    loginCustomerId?: string,
  ): Promise<unknown[]> {
    return this.base.request(
      'getting Google Ads search terms',
      async (http) =>
        this.base.unwrapList(
          await http.get(`/services/google-ads/search-terms/${campaignId}`, {
            params: {
              customerId,
              endDate,
              limit,
              loginCustomerId,
              startDate,
            },
          }),
        ),
      adsOnError('Google Ads', 'Failed to get Google Ads search terms'),
    );
  }

  // ── TikTok Ads (platform-generic ads gateway) ──

  listTikTokAdAccounts(credentialId: string): Promise<unknown[]> {
    return this.base.request(
      'listing TikTok ad accounts',
      async (http) =>
        this.base.unwrapList(
          await http.get('/ads/tiktok/accounts', { params: { credentialId } }),
        ),
      adsOnError('TikTok', 'Failed to list TikTok ad accounts'),
    );
  }

  listTikTokCampaigns(
    credentialId: string,
    adAccountId: string,
  ): Promise<unknown[]> {
    return this.base.request(
      'listing TikTok campaigns',
      async (http) =>
        this.base.unwrapList(
          await http.get('/ads/tiktok/campaigns', {
            params: { adAccountId, credentialId },
          }),
        ),
      adsOnError('TikTok', 'Failed to list TikTok campaigns'),
    );
  }

  getTikTokCampaignInsights(
    credentialId: string,
    adAccountId: string,
    campaignId: string,
    datePreset?: string,
    since?: string,
    until?: string,
  ): Promise<unknown> {
    return this.base.request(
      'getting TikTok campaign insights',
      async (http) =>
        this.base.unwrapData(
          await http.get(`/ads/tiktok/campaigns/${campaignId}/insights`, {
            params: { adAccountId, credentialId, datePreset, since, until },
          }),
        ),
      adsOnError('TikTok', 'Failed to get TikTok campaign insights'),
    );
  }

  getTikTokTopPerformers(
    credentialId: string,
    adAccountId: string,
    metric?: string,
    limit?: number,
    datePreset?: string,
  ): Promise<unknown[]> {
    return this.base.request(
      'getting TikTok top performers',
      async (http) =>
        this.base.unwrapList(
          await http.get('/ads/tiktok/top-performers', {
            params: { adAccountId, credentialId, datePreset, limit, metric },
          }),
        ),
      adsOnError('TikTok', 'Failed to get TikTok top performers'),
    );
  }

  listTikTokAdGroups(
    credentialId: string,
    adAccountId: string,
    campaignId: string,
  ): Promise<unknown[]> {
    return this.base.request(
      'listing TikTok ad groups',
      async (http) =>
        this.base.unwrapList(
          await http.get('/ads/tiktok/adsets', {
            params: { adAccountId, campaignId, credentialId },
          }),
        ),
      adsOnError('TikTok', 'Failed to list TikTok ad groups'),
    );
  }

  listTikTokAds(
    credentialId: string,
    adAccountId: string,
    adGroupId?: string,
  ): Promise<unknown[]> {
    return this.base.request(
      'listing TikTok ads',
      async (http) =>
        this.base.unwrapList(
          await http.get('/ads/tiktok/ads', {
            params: { adAccountId, adSetId: adGroupId, credentialId },
          }),
        ),
      adsOnError('TikTok', 'Failed to list TikTok ads'),
    );
  }

  // ── Ads gateway (platform-generic, `/ads/:platform/*`) ──

  getAdsAdSetInsights(params: AdsGatewayInsightsParams): Promise<unknown> {
    return this.base.request(
      'getting ad set insights',
      async (http) =>
        this.base.unwrapData(
          await http.get(
            `/ads/${params.platform}/adsets/${params.entityId}/insights`,
            { params: this.toGatewayQuery(params) },
          ),
        ),
      adsOnError(
        GATEWAY_PROVIDERS[params.platform],
        'Failed to get ad set insights',
      ),
    );
  }

  getAdsAdInsights(params: AdsGatewayInsightsParams): Promise<unknown> {
    return this.base.request(
      'getting ad insights',
      async (http) =>
        this.base.unwrapData(
          await http.get(
            `/ads/${params.platform}/ads/${params.entityId}/insights`,
            { params: this.toGatewayQuery(params) },
          ),
        ),
      adsOnError(
        GATEWAY_PROVIDERS[params.platform],
        'Failed to get ad insights',
      ),
    );
  }

  // ── Public ads research (discovery corpus + live archive search) ──

  discoverAds(params: AdsDiscoverParams): Promise<unknown> {
    return this.base.request(
      'discovering saved public ads',
      async (http) =>
        this.base.unwrapAttributes(
          await http.get('/ads/research/discover', {
            params: {
              brandId: params.brandId,
              countries: params.countries?.length
                ? params.countries.join(',')
                : undefined,
              keyword: params.keyword,
              limit: params.limit,
              mediaType: params.mediaType,
              platform: params.platform,
            },
          }),
        ),
      this.base.failWithDetail('Failed to discover saved public ads'),
    );
  }

  searchAds(params: AdsLiveSearchParams): Promise<unknown> {
    return this.base.request(
      'searching live public ad library',
      async (http) =>
        this.base.unwrapData(
          await http.post(
            '/ads/research/search',
            {
              brandId: params.brandId,
              countries: params.countries,
              keyword: params.keyword,
              limit: params.limit,
              mediaType: params.mediaType,
              platform: params.platform,
            },
            { timeout: 55_000 },
          ),
        ),
      this.base.failWithDetail('Failed to search public ad library'),
    );
  }

  private toGatewayQuery(
    params: AdsGatewayInsightsParams,
  ): Record<string, string | undefined> {
    return {
      adAccountId: params.adAccountId,
      credentialId: params.credentialId,
      datePreset: params.datePreset,
      loginCustomerId: params.loginCustomerId,
      since: params.since,
      until: params.until,
    };
  }
}
