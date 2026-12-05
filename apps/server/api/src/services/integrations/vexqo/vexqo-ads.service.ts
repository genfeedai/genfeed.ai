import { ByokService } from '@api/services/byok/byok.service';
import type { PaidCreativeFetchRequest } from '@api/services/paid-creative-research/interfaces/paid-creative-research.interface';
import { noteResearchRunStarted } from '@api/services/research-access/research-scan.context';
import { ByokProvider } from '@genfeedai/contracts';
import {
  archiveObject,
  type NormalizedPaidCreativeRecord,
  normalizeVexqoMetaAd,
} from '@genfeedai/integrations/ads';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const PAGE_ID_PATTERN = /^\d+$/;
const COUNTRY_PATTERN = /^(ALL|[A-Z]{2})$/;
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_PAGES_PER_COUNTRY = 2;

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException(
    'Vexqo Meta ad collection is unavailable. Check the connected key, balance and account limits.',
  );
}

/**
 * What a failed request tells us, without the request itself: an axios error
 * carries the request headers, and with them the organization's key.
 */
function describeRequestError(error: unknown): {
  code?: string;
  message?: string;
  status?: number;
} {
  if (typeof error !== 'object' || error === null) return {};
  const { code, message, response } = error as {
    code?: unknown;
    message?: unknown;
    response?: { status?: unknown };
  };
  return {
    code: typeof code === 'string' ? code : undefined,
    message: typeof message === 'string' ? message : undefined,
    status: typeof response?.status === 'number' ? response.status : undefined,
  };
}

@Traced()
@Injectable()
export class VexqoAdsService {
  constructor(
    private readonly http: HttpService,
    private readonly byok: ByokService,
    private readonly logger: LoggerService,
  ) {}

  async isConfigured(organizationId?: string): Promise<boolean> {
    return Boolean(await this.credential(organizationId));
  }

  private async credential(organizationId?: string) {
    if (!organizationId) return undefined;
    try {
      return await this.byok.lookupApiKey(organizationId, ByokProvider.VEXQO);
    } catch (error: unknown) {
      this.logger.warn('Vexqo key lookup failed', {
        error: error instanceof Error ? error.message : 'unknown',
        organizationId,
      });
      throw unavailable();
    }
  }

  /** The caller sees one message for every failure; the log keeps the cause. */
  private unavailable(
    cause: string,
    organizationId: string | undefined,
    details: Record<string, unknown> = {},
  ): ServiceUnavailableException {
    this.logger.warn('Vexqo Meta ad collection failed', {
      cause,
      organizationId,
      ...details,
    });
    return unavailable();
  }

  /** Undefined means opt-out; provider failures must never trigger paid Apify fallback. */
  async fetchCreatives(
    request: PaidCreativeFetchRequest,
  ): Promise<NormalizedPaidCreativeRecord[] | undefined> {
    const credential = await this.credential(request.organizationId);
    if (!credential) return undefined;
    const query = request.query.trim();
    const advertiserId = request.externalAdvertiserId?.trim() || query;
    const pageId =
      request.mode === 'advertiser' && PAGE_ID_PATTERN.test(advertiserId)
        ? advertiserId
        : undefined;
    if (!query || !Number.isFinite(request.limit) || request.limit < 1) {
      throw new BadRequestException(
        'Vexqo requires a search query and a positive limit.',
      );
    }
    if (!pageId && query.length > 100)
      throw new BadRequestException(
        'Vexqo keywords must be at most 100 characters.',
      );
    const total = Math.min(50, Math.floor(request.limit));
    const countries = [
      ...new Set(
        request.countries?.length
          ? request.countries.map((country) => country.toUpperCase())
          : ['ALL'],
      ),
    ].slice(0, Math.min(3, total));
    if (countries.some((country) => !COUNTRY_PATTERN.test(country)))
      throw new BadRequestException('Invalid Vexqo country filter.');
    const records = new Map<string, NormalizedPaidCreativeRecord>();
    // Sequential country reads work with Vexqo's single-concurrency trial.
    for (const [index, country] of countries.entries()) {
      const countryLimit = Math.ceil(
        (total - records.size) / (countries.length - index),
      );
      const params = new URLSearchParams({
        active_status: 'all',
        country,
        limit: String(countryLimit),
        media_type:
          request.mediaType === 'visual' ? 'all' : (request.mediaType ?? 'all'),
        view: 'compact',
      });
      params.set(pageId ? 'page_id' : 'q', pageId ?? query);
      const seenCursors = new Set<string>();
      const countryRecords = new Set<string>();
      for (let page = 0; page < MAX_PAGES_PER_COUNTRY; page++) {
        let body: Record<string, unknown>;
        // The request is sent from here on, so the scan it belongs to counts,
        // whatever the answer is. Only a refusal before this point releases it.
        if (request.organizationId)
          noteResearchRunStarted(request.organizationId);
        try {
          const response = await firstValueFrom(
            this.http.get<unknown>(
              `https://api.vexqo.dev/facebook/ads?${params}`,
              {
                headers: { 'X-API-Key': credential.apiKey },
                timeout: REQUEST_TIMEOUT_MS,
                maxRedirects: 0,
              },
            ),
          );
          body = archiveObject(response.data);
        } catch (error: unknown) {
          throw this.unavailable('request_failed', request.organizationId, {
            country,
            page,
            ...describeRequestError(error),
          });
        }
        const info = archiveObject(body.search_information);
        // A refusal is an upstream error in place of data. Even an HTTP 200
        // with valid ads can be incomplete, so it must not become a fresh poll.
        if (
          !Array.isArray(body.ads) ||
          typeof info.has_more !== 'boolean' ||
          typeof info.refused_requests !== 'number'
        )
          throw this.unavailable('malformed_response', request.organizationId, {
            country,
            page,
          });
        if (info.refused_requests !== 0)
          throw this.unavailable('refused_requests', request.organizationId, {
            country,
            page,
            refusedRequests: info.refused_requests,
          });
        if (info.ads_returned !== body.ads.length)
          throw this.unavailable('ads_count_mismatch', request.organizationId, {
            adsLength: body.ads.length,
            adsReturned: info.ads_returned,
            country,
            page,
          });
        const rows = body.ads.map(normalizeVexqoMetaAd);
        if (rows.some((row) => row === undefined))
          throw this.unavailable('unreadable_ad', request.organizationId, {
            country,
            page,
          });
        if (request.organizationId)
          await this.byok.incrementUsage(
            request.organizationId,
            ByokProvider.VEXQO,
          );
        for (const row of rows) {
          if (!row?.externalAdId) continue;
          if (
            request.mediaType === 'visual' &&
            !row.imageUrls?.length &&
            !row.videoUrls?.length
          )
            continue;
          // A country filter is not evidence that an ad targeted that country.
          if (
            !records.has(row.externalAdId) &&
            countryRecords.size < countryLimit &&
            records.size < total
          ) {
            records.set(row.externalAdId, row);
            countryRecords.add(row.externalAdId);
          }
        }
        if (
          !info.has_more ||
          countryRecords.size >= countryLimit ||
          records.size >= total
        )
          break;
        const cursor = info.next_cursor;
        if (typeof cursor !== 'string' || !cursor || seenCursors.has(cursor))
          throw this.unavailable('invalid_cursor', request.organizationId, {
            country,
            page,
          });
        seenCursors.add(cursor);
        params.set('cursor', cursor);
      }
    }
    return [...records.values()];
  }
}
