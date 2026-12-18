import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { CreateTrackedLinkDto } from '@api/collections/tracked-links/dto/create-tracked-link.dto';
import { TrackClickDto } from '@api/collections/tracked-links/dto/track-click.dto';
import { getShortLinkBaseUrl } from '@api/collections/tracked-links/utils/short-link-base-url.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { buildPaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { findOrThrow } from '@api/shared/utils/find-or-throw/find-or-throw.util';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { Prisma, type TrackedLink, toPrismaJson } from '@genfeedai/prisma';
import { cleanYouTubeUrl, isYouTubeUrl } from '@helpers/utm/youtube-url.helper';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { nanoid } from 'nanoid';

const EDGE_BRACKETS_PATTERN = /^\[|\]$/g;
const IPV4_SUFFIX_PATTERN = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/;
const TABLET_USER_AGENT_PATTERN =
  /(tablet|ipad|playbook|silk)|(android(?!.*mobile))/i;
const MOBILE_USER_AGENT_PATTERN =
  /mobile|iphone|ipod|android|blackberry|opera mini|iemobile/i;

/** Fields a caller is allowed to mutate on an existing tracked link. */
type TrackedLinkUpdatePayload = {
  isActive?: boolean;
  originalUrl?: string;
  title?: string;
};

/** What a post's links inherit from it, and whether its links are tracked. */
export type PostLinkContext = {
  brandId?: string;
  campaignName?: string;
  isEnabled: boolean;
};

type LinkPageOptions = { limit: number; page: number };
type CountryCacheEntry = { country?: string; expiresAt: number };
type ClickRateEntry = { count: number; resetAt: number };
type ClickStatsRow = { totalClicks: bigint; uniqueClicks: bigint };
type ClickBreakdownRow = {
  bucket: string;
  count: bigint;
  dimension: 'country' | 'date' | 'device' | 'referrer';
};
type ClickBreakdowns = {
  clicksByCountry: Record<string, number>;
  clicksByDate: Record<string, number>;
  clicksByDevice: Record<string, number>;
  clicksByReferrer: Record<string, number>;
};
type RequestHeaders = Record<string, string | string[] | undefined>;

/** The CTA stats rollup reads at most this many of a content item's links. */
const CONTENT_STATS_LINK_LIMIT = 500;
const CLICK_RATE_LIMIT = 120;
const CLICK_RATE_WINDOW_MS = 60_000;

@Traced()
@Injectable()
export class TrackedLinksService {
  private readonly clickRateLimiter = new Map<string, ClickRateEntry>();
  private readonly countryCache = new Map<string, CountryCacheEntry>();
  private readonly logger = new Logger(TrackedLinksService.name);

  constructor(private readonly prisma: PrismaService) {}

  private async assertBrandAccess(
    brandId: string | undefined,
    organizationId: string,
  ): Promise<string | undefined> {
    if (!brandId) return undefined;

    const brand = await findOrThrow(
      this.prisma.brand,
      {
        where: scopedWhere(organizationId, { id: brandId }),
      },
      'Brand',
      brandId,
    );

    return brand.id;
  }

  private async assertContentAccess(
    contentId: string | undefined,
    organizationId: string,
    brandId: string | undefined,
  ): Promise<string | undefined> {
    if (!contentId) return undefined;

    const content = await findOrThrow(
      this.prisma.ingredient,
      {
        where: scopedWhere(organizationId, {
          id: contentId,
          ...(brandId ? { brandId } : {}),
        }),
      },
      'Content',
      contentId,
    );

    return content.id;
  }

  private async assertPostAccess(
    postId: string | undefined,
    organizationId: string,
  ): Promise<string | undefined> {
    if (!postId) return undefined;

    const post = await findOrThrow(
      this.prisma.post,
      {
        where: scopedWhere(organizationId, { id: postId }),
      },
      'Post',
      postId,
    );

    return post.id;
  }

  /**
   * Generate tracking link with UTM parameters
   */
  async generateTrackingLink(
    dto: CreateTrackedLinkDto,
    organizationId: string,
  ): Promise<TrackedLink> {
    const brandId = await this.assertBrandAccess(dto.brandId, organizationId);
    const contentId = await this.assertContentAccess(
      dto.contentId,
      organizationId,
      brandId,
    );
    const postId = await this.assertPostAccess(dto.postId, organizationId);

    // Generate unique short code
    let shortCode = dto.customSlug || nanoid(8);

    // CRITICAL: Ensure uniqueness GLOBALLY (not just within organization)
    // Short links are resolved without organization context during redirects,
    // so collisions across organizations would cause cross-contamination
    let attempts = 0;
    while (attempts < 5) {
      // Short codes are globally unique across tenants (public redirects
      // resolve them without an organization), so this lookup is cross-org.
      const existing = await crossOrgUnsafe(
        async () =>
          // tenant-scope-ignore: short-code uniqueness is global, not per-organization
          await this.prisma.trackedLink.findFirst({
            where: { isDeleted: false, shortCode },
          }),
      );

      if (!existing) {
        break;
      }

      // If custom slug is taken, reject immediately
      if (dto.customSlug) {
        throw new Error(
          `Custom slug "${dto.customSlug}" is already in use. Please choose a different slug.`,
        );
      }

      shortCode = nanoid(8);
      attempts++;
    }

    if (attempts >= 5) {
      throw new Error('Failed to generate unique short code');
    }

    const utm = {
      campaign: dto.campaignName || dto.utm?.campaign,
      content: dto.contentId || dto.utm?.content,
      medium: dto.utm?.medium || 'social',
      source: dto.platform || dto.utm?.source || 'genfeed',
      term: dto.utm?.term,
    };
    const destinationUrl = this.buildUTMUrl(dto.url, utm);

    // Generate short URL
    const shortUrl = `${getShortLinkBaseUrl()}/${shortCode}`;

    const trackedLink = await this.prisma.trackedLink.create({
      data: {
        brandId,
        campaignName: dto.campaignName,
        contentId,
        contentType: dto.contentType,
        customSlug: dto.customSlug,
        isActive: true,
        isDeleted: false,
        organizationId,
        originalUrl: destinationUrl,
        platform: dto.platform,
        postId,
        shortCode,
        shortUrl,
        stats: toPrismaJson({
          totalClicks: 0,
          uniqueClicks: 0,
        }),
        ...(isYouTubeUrl(destinationUrl) ? {} : { utm: toPrismaJson(utm) }),
      },
    });

    this.logger.log(`Tracking link generated: ${shortUrl}`, {
      linkId: trackedLink.id,
      organizationId,
    });

    return trackedLink;
  }

  /**
   * The link already created for this post and destination, so a retried
   * publish reuses it instead of minting a second short code.
   */
  async findPostLink(
    postId: string,
    organizationId: string,
    url: string,
    platform: string | undefined,
    campaignName?: string,
  ): Promise<TrackedLink | null> {
    return this.prisma.trackedLink.findFirst({
      where: scopedWhere(organizationId, {
        isActive: true,
        originalUrl: this.buildUTMUrl(url, {
          campaign: campaignName,
          medium: 'social',
          source: platform || 'genfeed',
        }),
        postId,
      }),
    });
  }

  /**
   * The brand and campaign a post's links belong to, and whether they are
   * tracked: the post's own choice, then its thread's, then the organization's.
   */
  async getPostLinkContext(
    postId: string,
    organizationId: string,
  ): Promise<PostLinkContext> {
    const post = await this.prisma.post.findFirst({
      select: {
        brandId: true,
        campaign: { select: { name: true } },
        isLinkTrackingEnabled: true,
        organization: {
          select: { settings: { select: { isLinkTrackingEnabled: true } } },
        },
        parent: {
          select: {
            campaign: { select: { name: true } },
            isLinkTrackingEnabled: true,
          },
        },
      },
      where: scopedWhere(organizationId, { id: postId }),
    });

    return {
      brandId: post?.brandId ?? undefined,
      campaignName:
        post?.campaign?.name ?? post?.parent?.campaign?.name ?? undefined,
      isEnabled:
        post?.isLinkTrackingEnabled ??
        post?.parent?.isLinkTrackingEnabled ??
        post?.organization?.settings?.isLinkTrackingEnabled ??
        true,
    };
  }

  /**
   * Build URL with UTM parameters. YouTube ignores them and they break its
   * link previews, so a YouTube destination is only cleaned.
   */
  private buildUTMUrl(
    url: string,
    utm: Record<string, string | undefined>,
  ): string {
    const urlObj = this.parseRedirectUrl(url);
    if (isYouTubeUrl(urlObj.toString())) {
      return cleanYouTubeUrl(urlObj.toString());
    }

    // UTM parameters the destination already carries are the sender's own
    // campaign tagging; keep them instead of overwriting.
    for (const [key, value] of Object.entries(utm)) {
      const param = `utm_${key}`;
      if (value && !urlObj.searchParams.has(param)) {
        urlObj.searchParams.set(param, value);
      }
    }

    return urlObj.toString();
  }

  private parseRedirectUrl(url: string): URL {
    let urlObj: URL;

    try {
      urlObj = new URL(url);
    } catch {
      throw new BadRequestException('Tracked link URL must be absolute');
    }

    if (urlObj.protocol !== 'https:') {
      throw new BadRequestException('Tracked link URL must use HTTPS');
    }

    if (this.isBlockedRedirectHost(urlObj.hostname)) {
      throw new BadRequestException('Tracked link URL host is not allowed');
    }

    return urlObj;
  }

  private isBlockedRedirectHost(hostname: string): boolean {
    // Strip IPv6 brackets and any zone id before classifying the host.
    const host = hostname
      .toLowerCase()
      .replace(EDGE_BRACKETS_PATTERN, '')
      .split('%')[0];

    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local')
    ) {
      return true;
    }

    if (isIP(host) === 4) {
      return this.isBlockedIPv4(host);
    }

    if (isIP(host) === 6) {
      // IPv4-mapped IPv6 in dotted form (e.g. ::ffff:127.0.0.1) — re-check the
      // embedded IPv4 so loopback/private targets cannot slip through.
      const dottedV4 = host.match(IPV4_SUFFIX_PATTERN);
      if (dottedV4?.[1]) {
        return this.isBlockedIPv4(dottedV4[1]);
      }

      const groups = this.expandIPv6(host);

      // IPv4-mapped IPv6 in hex form (e.g. ::ffff:7f00:1).
      if (
        groups.slice(0, 5).every((group) => group === '0000') &&
        groups[5] === 'ffff'
      ) {
        const octets = [
          Number.parseInt(groups[6].slice(0, 2), 16),
          Number.parseInt(groups[6].slice(2), 16),
          Number.parseInt(groups[7].slice(0, 2), 16),
          Number.parseInt(groups[7].slice(2), 16),
        ];
        return this.isBlockedIPv4(octets.join('.'));
      }

      // Unspecified (::) and loopback (::1, including fully expanded forms).
      if (groups.every((group) => group === '0000')) {
        return true;
      }
      if (
        groups.slice(0, 7).every((group) => group === '0000') &&
        groups[7] === '0001'
      ) {
        return true;
      }

      // Unique-local fc00::/7 and link-local fe80::/10.
      const firstGroup = Number.parseInt(groups[0], 16);
      if (firstGroup >= 0xfc00 && firstGroup <= 0xfdff) {
        return true;
      }
      if (firstGroup >= 0xfe80 && firstGroup <= 0xfebf) {
        return true;
      }

      return false;
    }

    return false;
  }

  private isBlockedIPv4(host: string): boolean {
    const [a = 0, b = 0] = host.split('.').map((part) => Number(part));
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a === 169 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && b >= 18 && b <= 19)
    );
  }

  /**
   * Expand an IPv6 literal (without an embedded dotted IPv4 tail) into eight
   * zero-padded hextets so loopback/link-local/unique-local forms can be
   * compared regardless of `::` compression.
   */
  private expandIPv6(host: string): string[] {
    const [head, tail] = host.split('::');
    const headGroups = head ? head.split(':') : [];
    const tailGroups = tail === undefined ? null : tail ? tail.split(':') : [];

    const groups =
      tailGroups === null
        ? headGroups
        : [
            ...headGroups,
            ...Array<string>(
              Math.max(0, 8 - headGroups.length - tailGroups.length),
            ).fill('0'),
            ...tailGroups,
          ];

    return groups.map((group) => group.padStart(4, '0'));
  }

  /**
   * Get tracked link by ID
   */
  async getById(linkId: string, organizationId: string): Promise<TrackedLink> {
    const link = await findOrThrow(
      this.prisma.trackedLink,
      { where: scopedWhere(organizationId, { id: linkId }) },
      'Tracked link',
      linkId,
    );

    return link;
  }

  /**
   * Get tracked link by short code (for redirect)
   */
  async getByShortCode(shortCode: string): Promise<TrackedLink | null> {
    const result = await this.prisma.trackedLink.findFirst({
      where: { isActive: true, isDeleted: false, shortCode },
    });
    if (!result) {
      return null;
    }
    return result;
  }

  /**
   * Links for content, newest first, capped. Feeds the CTA stats rollup; the
   * listing endpoint pages through {@link listContentLinks} instead.
   */
  async getContentLinks(
    contentId: string,
    organizationId: string,
  ): Promise<TrackedLink[]> {
    return this.prisma.trackedLink.findMany({
      orderBy: { createdAt: 'desc' },
      take: CONTENT_STATS_LINK_LIMIT,
      where: scopedWhere(organizationId, { contentId }),
    });
  }

  /**
   * One page of the links for content
   */
  listContentLinks(
    contentId: string,
    organizationId: string,
    paging: LinkPageOptions,
  ): Promise<AggregatePaginateResult<TrackedLink>> {
    return this.findLinkPage(organizationId, { contentId }, paging);
  }

  /**
   * One page of the links for an organization
   */
  listOrganizationLinks(
    organizationId: string,
    filters: {
      brandId?: string;
      platform?: string;
      campaignName?: string;
      isActive?: boolean;
      postId?: string;
    },
    paging: LinkPageOptions,
  ): Promise<AggregatePaginateResult<TrackedLink>> {
    return this.findLinkPage(
      organizationId,
      {
        ...(filters.brandId ? { brandId: filters.brandId } : {}),
        ...(filters.campaignName ? { campaignName: filters.campaignName } : {}),
        ...(filters.isActive !== undefined
          ? { isActive: filters.isActive }
          : {}),
        ...(filters.platform ? { platform: filters.platform } : {}),
        ...(filters.postId ? { postId: filters.postId } : {}),
      },
      paging,
    );
  }

  private async findLinkPage(
    organizationId: string,
    filters: Prisma.TrackedLinkWhereInput,
    { limit, page }: LinkPageOptions,
  ): Promise<AggregatePaginateResult<TrackedLink>> {
    const where = scopedWhere(organizationId, filters);
    const [docs, totalDocs] = await Promise.all([
      this.prisma.trackedLink.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
        where,
      }),
      this.prisma.trackedLink.count({ where }),
    ]);

    return buildPaginatedResult(docs, totalDocs, page, limit);
  }

  /**
   * Track click
   */
  async trackClick(
    dto: TrackClickDto,
    req?: { ip?: string; headers?: RequestHeaders },
  ): Promise<void> {
    const link = await this.prisma.trackedLink.findFirst({
      where: { id: dto.linkId, isActive: true, isDeleted: false },
      select: { organizationId: true },
    });

    if (!link) {
      this.logger.warn(`Link not found for click tracking: ${dto.linkId}`);
      return;
    }

    this.assertClickRateLimit(dto.linkId, req?.ip);

    const userAgent =
      dto.userAgent || this.getHeader(req?.headers, 'user-agent');
    const device = this.getDeviceType(userAgent);

    const country = await this.getCountryFromIP(req?.ip);

    let isUnique = false;
    const visitorId =
      dto.sessionId || this.getVisitorKey(dto.linkId, req?.ip, userAgent);
    const sessionId = visitorId || `anon:${nanoid()}`;

    await this.prisma.$transaction(
      async (tx) => {
        isUnique = visitorId
          ? !(await tx.linkClick.findFirst({
              where: { linkId: dto.linkId, sessionId },
              select: { id: true },
            }))
          : false;

        await tx.linkClick.create({
          data: {
            country,
            device,
            gaClientId: dto.gaClientId,
            isUnique,
            linkId: dto.linkId,
            referrer: dto.referrer || this.getHeader(req?.headers, 'referer'),
            sessionId,
            timestamp: new Date(),
            userAgent,
          },
        });

        await this.refreshLinkStats(tx, dto.linkId, link.organizationId);
      },
      { isolationLevel: 'Serializable' },
    );

    this.logger.log(`Click tracked for link ${dto.linkId}`, {
      country,
      device,
      isUnique,
    });
  }

  /**
   * One visitor per link per day, from a hash of their address and browser, so
   * unique clicks need no cookie and no stored address.
   */
  private getVisitorKey(
    linkId: string,
    ip: string | undefined,
    userAgent: string | undefined,
  ): string | undefined {
    if (!ip || !userAgent) return undefined;
    const day = new Date().toISOString().slice(0, 10);
    const digest = createHash('sha256')
      .update(`${linkId}|${ip}|${userAgent}|${day}`)
      .digest('hex');
    return `visitor:${digest}`;
  }

  private getHeader(
    headers: RequestHeaders | undefined,
    name: string,
  ): string | undefined {
    const value = headers?.[name];
    return Array.isArray(value) ? value[0] : value;
  }

  private assertClickRateLimit(linkId: string, ip?: string): void {
    const key = `${linkId}:${ip?.split(',')[0]?.trim() || 'unknown'}`;
    const now = Date.now();

    for (const [entryKey, value] of this.clickRateLimiter) {
      if (now >= value.resetAt) {
        this.clickRateLimiter.delete(entryKey);
      }
    }

    const entry = this.clickRateLimiter.get(key);

    if (!entry || now >= entry.resetAt) {
      this.clickRateLimiter.set(key, {
        count: 1,
        resetAt: now + CLICK_RATE_WINDOW_MS,
      });
      return;
    }

    if (entry.count >= CLICK_RATE_LIMIT) {
      throw new HttpException(
        'Too many click tracking requests. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    entry.count++;
  }

  private async refreshLinkStats(
    tx: Pick<PrismaService, '$queryRaw' | 'trackedLink'>,
    linkId: string,
    organizationId: string,
  ): Promise<void> {
    const [stats] = await tx.$queryRaw<ClickStatsRow[]>(Prisma.sql`
      SELECT
        COUNT(*)::bigint AS "totalClicks",
        COUNT(DISTINCT "sessionId") FILTER (
          WHERE "sessionId" NOT LIKE 'anon:%'
        )::bigint AS "uniqueClicks"
      FROM "link_clicks"
      WHERE "linkId" = ${linkId}
    `);

    await tx.trackedLink.update({
      data: {
        stats: toPrismaJson({
          lastClickAt: new Date(),
          totalClicks: Number(stats?.totalClicks ?? 0),
          uniqueClicks: Number(stats?.uniqueClicks ?? 0),
        }),
      },
      where: scopedWhere(organizationId, { id: linkId }),
    });
  }

  private async getClickBreakdowns(
    linkIds: string[],
  ): Promise<ClickBreakdowns> {
    const result: ClickBreakdowns = {
      clicksByCountry: {},
      clicksByDate: {},
      clicksByDevice: {},
      clicksByReferrer: {},
    };

    if (linkIds.length === 0) {
      return result;
    }

    const rows = await this.prisma.$queryRaw<ClickBreakdownRow[]>(Prisma.sql`
      WITH scoped_clicks AS (
        SELECT "timestamp", "country", "device", "referrer"
        FROM "link_clicks"
        WHERE "linkId" IN (${Prisma.join(linkIds)})
      )
      SELECT
        breakdown.dimension,
        breakdown.bucket,
        COUNT(*)::bigint AS "count"
      FROM scoped_clicks
      CROSS JOIN LATERAL (
        VALUES
          ('date', TO_CHAR(scoped_clicks."timestamp" AT TIME ZONE 'UTC', 'YYYY-MM-DD')),
          ('country', scoped_clicks."country"),
          ('device', scoped_clicks."device"),
          (
            'referrer',
            LOWER(
              SUBSTRING(
                scoped_clicks."referrer"
                FROM '^[[:alpha:]][[:alnum:]+.-]*://(?:[^@/]*@)?(\\[[^]]+\\]|[^:/?#]+)'
              )
            )
          )
      ) AS breakdown(dimension, bucket)
      WHERE breakdown.bucket IS NOT NULL AND breakdown.bucket <> ''
      GROUP BY breakdown.dimension, breakdown.bucket
    `);

    for (const row of rows) {
      const count = Number(row.count);
      switch (row.dimension) {
        case 'country':
          result.clicksByCountry[row.bucket] = count;
          break;
        case 'date':
          result.clicksByDate[row.bucket] = count;
          break;
        case 'device':
          result.clicksByDevice[row.bucket] = count;
          break;
        case 'referrer':
          result.clicksByReferrer[row.bucket] = count;
          break;
      }
    }

    return result;
  }

  /**
   * Get link performance
   */
  async getLinkPerformance(
    linkId: string,
    organizationId: string,
  ): Promise<{
    linkId: string;
    url: string;
    shortUrl: string;
    contentId?: string;
    contentType?: string;
    platform?: string;
    totalClicks: number;
    uniqueClicks: number;
    clicksByDate: Record<string, number>;
    clicksByCountry: Record<string, number>;
    clicksByDevice: Record<string, number>;
    clicksByReferrer: Record<string, number>;
    createdAt: Date;
    lastClickAt?: Date;
  }> {
    const link = await this.getById(linkId, organizationId);

    const clickBreakdowns = await this.getClickBreakdowns([linkId]);

    const linkDoc = link as unknown as Record<string, unknown> & {
      stats: { totalClicks: number; uniqueClicks: number; lastClickAt?: Date };
      createdAt: Date;
    };

    return {
      ...clickBreakdowns,
      contentId: (linkDoc.contentId as string) ?? undefined,
      contentType: linkDoc.contentType as string | undefined,
      createdAt: linkDoc.createdAt,
      lastClickAt: linkDoc.stats?.lastClickAt,
      linkId: String(linkDoc.id),
      platform: linkDoc.platform as string | undefined,
      shortUrl: linkDoc.shortUrl as string,
      totalClicks: linkDoc.stats?.totalClicks ?? 0,
      uniqueClicks: linkDoc.stats?.uniqueClicks ?? 0,
      url: linkDoc.originalUrl as string,
    };
  }

  /**
   * Get CTA stats for content
   */
  async getContentCTAStats(
    contentId: string,
    organizationId: string,
  ): Promise<{
    contentId: string;
    contentType: string;
    totalLinks: number;
    totalClicks: number;
    uniqueClicks: number;
    avgClicksPerLink: number;
    topLink?: { url: string; clicks: number };
    clickTrend: 'up' | 'down' | 'stable';
    clicksByDate: Record<string, number>;
  }> {
    const links = await this.getContentLinks(contentId, organizationId);

    const linkDocs = links as unknown as Array<{
      id: string;
      contentType?: string;
      shortUrl: string;
      stats: { totalClicks: number; uniqueClicks: number };
    }>;

    const totalLinks = linkDocs.length;
    const totalClicks = linkDocs.reduce(
      (sum, link) => sum + link.stats.totalClicks,
      0,
    );
    const uniqueClicks = linkDocs.reduce(
      (sum, link) => sum + link.stats.uniqueClicks,
      0,
    );
    const avgClicksPerLink = totalLinks > 0 ? totalClicks / totalLinks : 0;

    const topLink = linkDocs.reduce(
      (
        best: {
          id: string;
          shortUrl: string;
          stats: { totalClicks: number };
        } | null,
        link,
      ) => {
        return link.stats.totalClicks > (best?.stats.totalClicks || 0)
          ? link
          : best;
      },
      null,
    );

    const linkIds = linkDocs.map((l) => l.id);
    const { clicksByDate } = await this.getClickBreakdowns(linkIds);

    // Calculate trend (last 7 days vs previous 7 days)
    const dates = Object.keys(clicksByDate).sort();
    const recent7 = dates
      .slice(-7)
      .reduce((sum, date) => sum + (clicksByDate[date] || 0), 0);
    const previous7 = dates
      .slice(-14, -7)
      .reduce((sum, date) => sum + (clicksByDate[date] || 0), 0);

    let clickTrend: 'up' | 'down' | 'stable';
    if (recent7 > previous7 * 1.1) {
      clickTrend = 'up';
    } else if (recent7 < previous7 * 0.9) {
      clickTrend = 'down';
    } else {
      clickTrend = 'stable';
    }

    return {
      avgClicksPerLink,
      clicksByDate,
      clickTrend,
      contentId,
      contentType: linkDocs[0]?.contentType || 'unknown',
      topLink: topLink
        ? {
            clicks: topLink.stats.totalClicks,
            url: topLink.shortUrl,
          }
        : undefined,
      totalClicks,
      totalLinks,
      uniqueClicks,
    };
  }

  /**
   * Update tracked link — only whitelisted mutable fields are applied.
   */
  async update(
    linkId: string,
    organizationId: string,
    updates: TrackedLinkUpdatePayload,
  ): Promise<TrackedLink | null> {
    // Allowlist: only safe, user-editable fields are forwarded to the DB.
    // shortCode, organizationId, stats, etc. must never be mutated via this path.
    const safeData: Prisma.TrackedLinkUpdateManyMutationInput = {};
    if (updates.isActive !== undefined) safeData.isActive = updates.isActive;
    if (updates.originalUrl !== undefined) {
      safeData.originalUrl = cleanYouTubeUrl(
        this.parseRedirectUrl(updates.originalUrl).toString(),
      );
      // The stored card describes the old destination.
      safeData.card = Prisma.DbNull;
    }
    if (updates.title !== undefined) safeData.title = updates.title;

    // Wrap the update and the subsequent read in a single transaction so the
    // returned document is always the row that was just mutated (no TOCTOU
    // window between the updateMany count-check and the findFirst readback).
    const result = await this.prisma.$transaction(async (tx) => {
      // Scope the write itself by organizationId so ownership is enforced on the
      // mutation, not just on a preceding read (defense-in-depth against
      // cross-tenant writes if the read/write ever drift apart).
      const { count } = await tx.trackedLink.updateMany({
        data: safeData,
        where: scopedWhere(organizationId, { id: linkId }),
      });

      if (count !== 1) {
        throw new NotFoundException('Tracked link', linkId);
      }

      return tx.trackedLink.findFirst({
        where: scopedWhere(organizationId, { id: linkId }),
      });
    });

    this.logger.log(`Tracked link updated: ${linkId}`);
    return result;
  }

  /**
   * Delete tracked link (soft delete)
   */
  async delete(linkId: string, organizationId: string): Promise<void> {
    // Scope the soft-delete write by organizationId so a tracked link can only
    // be deleted within its owning tenant (defense-in-depth: no read/write split
    // that could be bypassed by a future caller or a cross-tenant id leak).
    const { count } = await this.prisma.trackedLink.updateMany({
      data: { isDeleted: true },
      where: scopedWhere(organizationId, { id: linkId }),
    });

    if (count !== 1) {
      throw new NotFoundException('Tracked link', linkId);
    }

    this.logger.log(`Tracked link deleted: ${linkId}`);
  }

  /**
   * Get device type from user agent
   */
  private getDeviceType(userAgent?: string): string {
    if (!userAgent) {
      return 'unknown';
    }

    const ua = userAgent.toLowerCase();
    if (TABLET_USER_AGENT_PATTERN.test(ua)) {
      return 'tablet';
    }
    if (MOBILE_USER_AGENT_PATTERN.test(ua)) {
      return 'mobile';
    }
    return 'desktop';
  }

  /**
   * Get country from IP using free geolocation API
   */
  private async getCountryFromIP(ip?: string): Promise<string | undefined> {
    const normalizedIp = ip?.split(',')[0]?.trim();
    // Only forward valid, globally-routable IP literals into the outbound
    // geolocation URL. Without this guard an attacker-controlled
    // X-Forwarded-For value (e.g. `1.1.1.1/../v1/admin?x=`) would be
    // interpolated into the ipapi.co path and probe arbitrary endpoints on the
    // third-party host. isBlockedRedirectHost() already covers all private /
    // reserved ranges (loopback, RFC-1918, link-local, unique-local, IPv4-mapped
    // IPv6, etc.) so we reuse it here instead of maintaining a separate list.
    if (!normalizedIp || isIP(normalizedIp) === 0) {
      return undefined;
    }
    if (this.isBlockedRedirectHost(normalizedIp)) {
      return undefined;
    }

    const cached = this.countryCache.get(normalizedIp);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.country;
    }

    try {
      const response = await fetch(
        `https://ipapi.co/${normalizedIp}/country/`,
        {
          signal: AbortSignal.timeout(1000), // 1 second timeout
        },
      );

      if (response.ok) {
        const country = await response.text();
        const trimmedCountry = country.trim() || undefined;
        this.countryCache.set(normalizedIp, {
          country: trimmedCountry,
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        });
        return trimmedCountry;
      }
    } catch (error: unknown) {
      this.logger.warn(`IP geolocation failed for ${normalizedIp}`, error);
    }

    this.countryCache.set(normalizedIp, {
      country: undefined,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return undefined;
  }
}
