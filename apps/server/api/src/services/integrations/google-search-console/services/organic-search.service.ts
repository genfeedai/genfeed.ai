import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import { CredentialRefreshRejectedException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  GoogleSearchConsoleDimension,
  OrganicSearchReport,
  OrganicSearchResult,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { BadRequestException, Injectable } from '@nestjs/common';
import { GoogleSearchConsoleService } from './google-search-console.service';
import {
  searchOpportunities,
  searchTotals,
  searchWindows,
} from './organic-search.util';
import { auditSearchPage, isPropertyPage } from './search-page-audit.util';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

interface SearchBinding {
  organizationId: string;
  userId: string;
  brandId: string;
  credentialId: string;
  siteUrl: string;
}

interface SearchScope {
  organizationId: string;
  userId: string;
  brandId: string;
  siteUrl?: string;
  days?: number;
  archive?: boolean;
  propertiesOnly?: boolean;
}
@Traced()
@Injectable()
export class OrganicSearchService {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly google: GoogleSearchConsoleService,
    private readonly cache: CacheService,
    private readonly prisma: PrismaService,
  ) {}

  async read(
    scope: SearchScope,
    now = new Date(),
  ): Promise<OrganicSearchResult> {
    return this.load(scope, now, false);
  }
  async review(scope: SearchScope, now = new Date()) {
    await this.load({ ...scope, days: 28 }, now, true);
  }
  private async load(
    scope: SearchScope,
    now: Date,
    scheduled: boolean,
  ): Promise<OrganicSearchResult> {
    const { organizationId, userId, brandId, siteUrl, days = 28 } = scope;
    if (
      !organizationId ||
      !userId ||
      !brandId ||
      ![7, 28, 30, 90].includes(days)
    )
      throw new BadRequestException(
        'Choose a brand and a supported search period.',
      );
    const accounts = await this.credentials.find({
      organizationId,
      userId,
      brandId,
      platform: CredentialPlatform.GOOGLE_SEARCH_CONSOLE,
      isConnected: true,
      isDeleted: false,
    });
    const properties = accounts.flatMap((account) =>
      account.externalId ? [account.externalId] : [],
    );
    if (scope.propertiesOnly) return { properties };
    const selected =
      siteUrl ?? (properties.length === 1 ? properties[0] : undefined);
    if (!selected) return { properties };
    const account = accounts.find((row) => row.externalId === selected);
    if (!account?.accessToken)
      throw new BadRequestException(
        'Choose a connected Search Console property.',
      );
    const binding = {
      organizationId,
      brandId,
      userId,
      credentialId: account.id,
      siteUrl: selected,
    };
    if (scope.archive) {
      const archive: NonNullable<OrganicSearchResult['archive']> = [];
      const batchSize = 1000;
      for (;;) {
        const last = archive.at(-1);
        const batch = await this.prisma.searchDailyMetric.findMany({
          take: batchSize,
          ...(last
            ? {
                cursor: {
                  credentialId_organizationId_brandId_userId_siteUrl_day_generativeAi:
                    {
                      ...binding,
                      day: last.day,
                      generativeAi: last.generativeAi,
                    },
                },
                skip: 1,
              }
            : {}),
          where: binding,
          select: {
            day: true,
            generativeAi: true,
            clicks: true,
            impressions: true,
            position: true,
          },
          orderBy: [{ day: 'asc' }, { generativeAi: 'asc' }],
        });
        archive.push(...batch);
        if (batch.length < batchSize) break;
      }
      return { properties, archive };
    }
    const window = searchWindows(days, now);
    const key = JSON.stringify([
      'organic-search-v2',
      organizationId,
      brandId,
      userId,
      account.id,
      selected,
      account.connectedAt,
    ]);
    const reportKey = `${key}:${days}:${window.endDate}`;
    const weeklyKey = `${key}:weekly`;
    const weeklyReview =
      await this.cache.get<NonNullable<OrganicSearchResult['weeklyReview']>>(
        weeklyKey,
      );
    const cached = scheduled
      ? undefined
      : await this.cache.get<OrganicSearchReport>(reportKey);
    const report =
      cached ??
      (await this.freshReport(
        account,
        scope,
        selected,
        window,
        scheduled ? binding : undefined,
      ));
    if (!cached) await this.cache.set(reportKey, report, { ttl: 86400 });
    if (
      scheduled &&
      (!weeklyReview ||
        Date.parse(report.endDate) - Date.parse(weeklyReview.endDate) >=
          7 * 86400000)
    ) {
      await this.cache.set(
        weeklyKey,
        { endDate: report.endDate, opportunities: report.opportunities },
        { ttl: 14 * 86400 },
      );
    }
    return { properties, report, weeklyReview: weeklyReview ?? undefined };
  }
  private async freshReport(
    account: CredentialDocument,
    scope: SearchScope,
    selected: string,
    window: ReturnType<typeof searchWindows>,
    archive?: SearchBinding,
  ) {
    const { organizationId, userId, brandId } = scope;
    if (!account.accessToken)
      throw new BadRequestException('Reconnect Search Console.');
    let token = account.accessToken;
    if (
      account.accessTokenExpiry &&
      new Date(account.accessTokenExpiry).getTime() <= Date.now() + 60000
    ) {
      await this.google
        .refreshToken(organizationId, brandId, account.id)
        .catch((error: unknown) => {
          // A revoked grant is the caller's to reconnect, not a sign-out.
          if (error instanceof CredentialRefreshRejectedException) {
            throw new BadRequestException(error.message);
          }
          throw error;
        });
      const refreshed = await this.credentials.findOneSelect(
        {
          id: account.id,
          organizationId,
          userId,
          brandId,
          externalId: selected,
          isConnected: true,
          platform: CredentialPlatform.GOOGLE_SEARCH_CONSOLE,
        },
        { accessToken: true },
      );
      if (!refreshed?.accessToken)
        throw new BadRequestException('Reconnect Search Console.');
      token = refreshed.accessToken;
    }
    return this.collect(
      EncryptionUtil.decrypt(token),
      selected,
      window,
      archive,
    );
  }
  private async collect(
    token: string,
    siteUrl: string,
    window: ReturnType<typeof searchWindows>,
    archive?: SearchBinding,
  ): Promise<OrganicSearchReport> {
    const rows = async (
      dimensions: GoogleSearchConsoleDimension[],
      previous = false,
      rowLimit = 1000,
    ) =>
      (
        await this.google.getSearchAnalytics(token, {
          siteUrl,
          dimensions,
          rowLimit,
          startDate: previous ? window.previousStartDate : window.startDate,
          endDate: previous ? window.previousEndDate : window.endDate,
        })
      ).rows;
    // Date-only requests fit Google's entire retention window in one page.
    const dated = async (generativeAi: boolean) => {
      const start = new Date(window.endDate);
      start.setUTCMonth(start.getUTCMonth() - 16, 1);
      const { rows: history } = await this.google.getSearchAnalytics(token, {
        siteUrl,
        dimensions: ['date'],
        rowLimit: 1000,
        startDate: archive
          ? start.toISOString().slice(0, 10)
          : window.previousStartDate,
        endDate: window.endDate,
        ...(generativeAi ? { scope: 'generativeAi' as const } : {}),
      });
      return history.filter(
        (row) => row.date && DAY.test(row.date) && row.date <= window.endDate,
      );
    };
    const [history, ai] = await Promise.all([
      dated(false),
      dated(true).catch(() => null),
    ]);
    if (archive) {
      const data = [history, ai ?? []].flatMap((series, index) =>
        series.map((row) => ({
          ...archive,
          day: row.date as string,
          generativeAi: index === 1,
          clicks: row.clicks,
          impressions: row.impressions,
          position: index === 1 ? null : row.position,
        })),
      );
      if (data.length)
        await this.prisma.searchDailyMetric.createMany({
          data,
          skipDuplicates: true,
        });
    }
    const period = (series: typeof history, previous = false) =>
      series.filter(
        ({ date }) =>
          date &&
          (previous
            ? date >= window.previousStartDate && date <= window.previousEndDate
            : date >= window.startDate),
      );
    const daily = period(history);
    const before = period(history, true);
    const aiTotals = (series: typeof history) => {
      if (!series.length) return null;
      const { clicks, impressions, ctr } = searchTotals(series);
      return { clicks, impressions, ctr };
    };
    const generativeAi = ai
      ? { current: aiTotals(period(ai)), previous: aiTotals(period(ai, true)) }
      : null;
    const [pages, priorPages] = await Promise.all([
      rows(['page']),
      rows(['page'], true),
    ]);
    const [pairs, queries, countries, devices] = await Promise.all([
      rows(['query', 'page'], false, 2500),
      rows(['query'], false, 30),
      rows(['country'], false, 15),
      rows(['device']),
    ]);
    const opportunities = searchOpportunities(pairs, pages, priorPages);
    const targets = [
      ...new Set([
        ...opportunities.map((item) => item.page),
        ...pages.map((row) => row.page),
      ]),
    ]
      .filter((page): page is string => !!page && isPropertyPage(siteUrl, page))
      .slice(0, 3);
    const [sitemaps, audits] = await Promise.all([
      this.google.sitemaps(token, siteUrl),
      Promise.all(
        targets.map(async (page) => {
          const [audit, indexing] = await Promise.all([
            auditSearchPage(page),
            this.google.indexStatus(token, siteUrl, page),
          ]);
          return { ...audit, indexing };
        }),
      ),
    ]);
    return {
      siteUrl,
      ...window,
      generativeAi,
      current: searchTotals(daily),
      previous: searchTotals(before),
      daily,
      queries,
      countries,
      devices,
      pages: pages.slice(0, 30),
      opportunities,
      sitemaps,
      audits,
    };
  }
}
