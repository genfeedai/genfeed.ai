import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { CacheService } from '@api/services/cache/cache.service';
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

interface SearchScope {
  organizationId: string;
  userId: string;
  brandId: string;
  siteUrl?: string;
  days?: number;
}
@Traced()
@Injectable()
export class OrganicSearchService {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly google: GoogleSearchConsoleService,
    private readonly cache: CacheService,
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
    const selected =
      siteUrl ?? (properties.length === 1 ? properties[0] : undefined);
    if (!selected) return { properties };
    const account = accounts.find((row) => row.externalId === selected);
    if (!account?.accessToken)
      throw new BadRequestException(
        'Choose a connected Search Console property.',
      );
    const window = searchWindows(days, now);
    const key = JSON.stringify([
      'organic-search',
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
    const cached = await this.cache.get<OrganicSearchReport>(reportKey);
    const report =
      cached ?? (await this.freshReport(account, scope, selected, window));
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
  ) {
    const { organizationId, userId, brandId } = scope;
    if (!account.accessToken)
      throw new BadRequestException('Reconnect Search Console.');
    let token = account.accessToken;
    if (
      account.accessTokenExpiry &&
      new Date(account.accessTokenExpiry).getTime() <= Date.now() + 60000
    ) {
      await this.google.refreshToken(organizationId, brandId, account.id);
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
    return this.collect(EncryptionUtil.decrypt(token), selected, window);
  }
  private async collect(
    token: string,
    siteUrl: string,
    window: ReturnType<typeof searchWindows>,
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
    const [daily, before, pages, priorPages] = await Promise.all([
      rows(['date']),
      rows(['date'], true),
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
