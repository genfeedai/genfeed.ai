/**
 * Analytics Export Service
 * CSV/XLSX export of published-post analytics. Owns the five platform-service
 * integrations used only for export. Extracted from AnalyticsService (#753).
 */

import {
  assertPlatformAvailable,
  withoutHiddenYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { PinterestService } from '@api/services/integrations/pinterest/services/pinterest.service';
import { TiktokService } from '@api/services/integrations/tiktok/services/tiktok.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { CredentialPlatform, PublishStatus } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';
import type {
  ExportPostData,
  ExportRowData,
  PlatformStats,
  ProcessedExportData,
} from './analytics.types';

const UPPERCASE_LETTER_GROUPS_PATTERN = /([A-Z])/g;
const FIRST_CHAR_PATTERN = /^./;
const FORMULA_PREFIX_PATTERN = /^[=+\-@]/;
const CSV_SPECIAL_CHARS_PATTERN = /[",\n]/;
const DOUBLE_QUOTES_PATTERN = /"/g;

const MAX_ANALYTICS_EXPORT_ROWS = 5_000;
const MAX_ANALYTICS_EXPORT_RANGE_DAYS = 366;
const ANALYTICS_EXPORT_FIELDS = new Set<string>([
  'comments',
  'createdAt',
  'description',
  'extension',
  'id',
  'isRepeat',
  'likes',
  'maxRepeats',
  'model',
  'platform',
  'publicationDate',
  'repeatCount',
  'repeatFrequency',
  'repeatInterval',
  'scheduledDate',
  'status',
  'style',
  'tags',
  'title',
  'updatedAt',
  'videoDescription',
  'videoLabel',
  'views',
] satisfies readonly (keyof ProcessedExportData)[]);

export interface AnalyticsExportScope {
  readonly brandId?: string;
  readonly endDate?: string;
  readonly organizationId?: string;
  readonly platform?: string;
  readonly postId?: string;
  readonly startDate?: string;
}

@Traced()
@Injectable()
export class AnalyticsExportService {
  constructor(
    private readonly postsService: PostsService,
    private readonly youtubeService: YoutubeService,
    private readonly tiktokService: TiktokService,
    private readonly instagramService: InstagramService,
    private readonly pinterestService: PinterestService,
    private readonly twitterService: TwitterService,
    private readonly loggerService: LoggerService,
  ) {}

  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async exportData(
    format: 'csv' | 'xlsx',
    fields: string[],
    scope: AnalyticsExportScope = {},
  ): Promise<Buffer | string> {
    if (
      fields.length === 0 ||
      fields.some((field) => !ANALYTICS_EXPORT_FIELDS.has(field))
    ) {
      throw new BadRequestException('Invalid analytics export fields');
    }
    const data = await this.getExportData(scope);

    if (format === 'csv') {
      return this.generateCsv(data, fields);
    } else {
      return this.generateXlsx(data, fields);
    }
  }

  private async getExportData(
    scope: AnalyticsExportScope,
  ): Promise<ProcessedExportData[]> {
    const matchStage: Record<string, unknown> = {
      status: PublishStatus.PUBLISHED,
    };
    if (scope.organizationId) {
      matchStage.organizationId = scope.organizationId;
    }
    if (scope.brandId) {
      matchStage.brandId = scope.brandId;
    }
    if (scope.platform) {
      assertPlatformAvailable(scope.platform);
      matchStage.platform = scope.platform;
    }
    if (scope.postId) {
      matchStage.id = scope.postId;
    }
    if (scope.startDate || scope.endDate) {
      matchStage.publicationDate = this.getPublicationDateFilter(scope);
    }

    // The credential relation is what carries the publishing platform and the
    // account identity; without an explicit include the rows come back with no
    // credential at all.
    const aggregate = {
      include: {
        credential: { select: { id: true, platform: true } },
      },
      where: matchStage,
    };

    const result = await this.postsService.findAll(aggregate, {
      limit: MAX_ANALYTICS_EXPORT_ROWS,
      page: 1,
      pagination: true,
      sort: { publicationDate: -1 },
    });
    const docs = withoutHiddenYoutube(
      (result as unknown as { docs?: ExportPostData[] }).docs || [],
      (doc) => doc.credential.platform,
    );

    // Batch fetch analytics by platform to avoid N+1 queries
    const statsMap = await this.batchFetchAnalytics(docs);

    const processedData: ProcessedExportData[] = docs.map((pub) => {
      const platform = pub.credential.platform;
      const stats = statsMap.get(pub.id) || {
        comments: 0,
        likes: 0,
        views: pub.views || 0,
      };

      return {
        comments: stats.comments,
        createdAt: pub.createdAt,
        description: pub.description,
        extension: pub.metadata?.extension || '',
        id: pub.id,
        isRepeat: pub.isRepeat,
        likes: stats.likes,
        maxRepeats: pub.maxRepeats || 0,
        model: pub.metadata?.model || '',
        platform: platform,
        publicationDate: pub.publicationDate,
        repeatCount: pub.repeatCount || 0,
        repeatFrequency: pub.repeatFrequency || '',
        repeatInterval: pub.repeatInterval || 0,
        scheduledDate: pub.scheduledDate,
        status: pub.status,
        style: pub.metadata?.style || '',
        tags: pub.tags?.join(',') || '',
        title: pub.label,
        updatedAt: pub.updatedAt,
        videoDescription: pub.metadata?.description || '',
        videoLabel: pub.metadata?.label || '',
        views: stats.views,
      };
    });

    return processedData;
  }

  private getPublicationDateFilter(
    scope: AnalyticsExportScope,
  ): Record<string, Date> {
    const startDate = scope.startDate
      ? new Date(`${scope.startDate}T00:00:00.000Z`)
      : undefined;
    const endDate = scope.endDate
      ? new Date(`${scope.endDate}T23:59:59.999Z`)
      : undefined;

    if (
      (startDate && Number.isNaN(startDate.getTime())) ||
      (endDate && Number.isNaN(endDate.getTime()))
    ) {
      throw new BadRequestException('Invalid analytics export date range');
    }
    if (startDate && endDate) {
      const durationDays =
        Math.floor((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;
      if (durationDays < 1 || durationDays > MAX_ANALYTICS_EXPORT_RANGE_DAYS) {
        throw new BadRequestException(
          `Analytics exports support at most ${MAX_ANALYTICS_EXPORT_RANGE_DAYS} days`,
        );
      }
    }

    return {
      ...(startDate ? { gte: startDate } : {}),
      ...(endDate ? { lte: endDate } : {}),
    };
  }

  /**
   * Batch fetch analytics by platform to avoid N+1 queries
   * Groups posts by platform and fetches in parallel with concurrency limit
   */
  private async batchFetchAnalytics(
    docs: ExportPostData[],
  ): Promise<Map<string, PlatformStats>> {
    const statsMap = new Map<string, PlatformStats>();

    // Group posts by platform
    const postsByPlatform = new Map<CredentialPlatform, ExportPostData[]>();
    for (const doc of docs) {
      if (!doc.externalId) {
        continue;
      }
      const platform = doc.credential.platform;
      if (!postsByPlatform.has(platform)) {
        postsByPlatform.set(platform, []);
      }
      postsByPlatform.get(platform)?.push(doc);
    }

    // Fetch analytics for each platform in parallel
    const platformPromises = Array.from(postsByPlatform.entries()).map(
      async ([platform, posts]) => {
        // Process posts for this platform with concurrency limit
        const BATCH_SIZE = 10;
        for (let i = 0; i < posts.length; i += BATCH_SIZE) {
          const batch = posts.slice(i, i + BATCH_SIZE);
          const batchPromises = batch.map(async (post) => {
            if (!post.externalId) {
              return;
            }
            try {
              const stats = await this.fetchPlatformStats(
                platform,
                post.organizationId,
                post.brandId,
                post.externalId,
                post.credential.id,
                Boolean(post.parentId),
              );
              statsMap.set(post.id, stats);
            } catch (error) {
              this.loggerService?.error('fetch stats failed', {
                error,
                externalId: post.externalId,
                platform,
              });
              statsMap.set(post.id, {
                comments: 0,
                likes: 0,
                views: post.views || 0,
              });
            }
          });
          await Promise.all(batchPromises);
        }
      },
    );

    await Promise.all(platformPromises);
    return statsMap;
  }

  /**
   * Fetch stats for a single post from the appropriate platform service
   */
  private async fetchPlatformStats(
    platform: CredentialPlatform,
    organizationId: string,
    brandId: string,
    externalId: string,
    credentialId: string,
    isThreadChild: boolean,
  ): Promise<PlatformStats> {
    switch (platform) {
      case CredentialPlatform.YOUTUBE:
        return this.youtubeService.getMediaAnalytics(
          organizationId,
          brandId,
          externalId,
          credentialId,
        );
      case CredentialPlatform.TIKTOK:
        return this.tiktokService.getMediaAnalytics(
          organizationId,
          brandId,
          externalId,
          credentialId,
        );
      case CredentialPlatform.INSTAGRAM:
        if (isThreadChild) {
          // Instagram thread children are comments, which have no view count.
          const { comments, likes } =
            await this.instagramService.getCommentAnalytics(
              organizationId,
              brandId,
              externalId,
              credentialId,
            );
          return { comments, likes, views: 0 };
        }
        return this.instagramService.getMediaAnalytics(
          organizationId,
          brandId,
          externalId,
          credentialId,
        );
      case CredentialPlatform.TWITTER:
        return this.twitterService.getMediaAnalytics(externalId);
      case CredentialPlatform.PINTEREST:
        return this.pinterestService.getMediaAnalytics(
          organizationId,
          brandId,
          externalId,
          credentialId,
        );
      default:
        return { comments: 0, likes: 0, views: 0 };
    }
  }

  private generateCsv(data: ProcessedExportData[], fields: string[]): string {
    if (data.length === 0) {
      return fields.join(',');
    }

    const headers = fields.join(',');
    const rows = data.map((item: ProcessedExportData) => {
      return fields
        .map((field) => {
          const value = item[field as keyof ProcessedExportData];
          if (value == null) {
            return '';
          }
          return this.escapeCsv(String(value));
        })
        .join(',');
    });

    return [headers, ...rows].join('\n');
  }

  private async generateXlsx(
    data: ProcessedExportData[],
    fields: string[],
  ): Promise<Buffer> {
    // Loaded on the first xlsx export: the library holds about 6 MB of live
    // heap, and most processes never write a workbook.
    const { Workbook } = await import('exceljs');
    const workbook = new Workbook();
    const worksheet = workbook.addWorksheet('Export Data');

    // Add headers
    worksheet.columns = fields.map((field) => ({
      header: this.formatFieldName(field),
      key: field,
      width: 20,
    }));

    // Add data
    data.forEach((item) => {
      const row: ExportRowData = {};
      fields.forEach((field) => {
        row[field] = item[field as keyof ProcessedExportData];
      });
      worksheet.addRow(row);
    });

    // Style the header row
    worksheet.getRow(1).font = { bold: true };
    worksheet.getRow(1).fill = {
      fgColor: { argb: 'FFE0E0E0' },
      pattern: 'solid',
      type: 'pattern',
    };

    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  private formatFieldName(field: string): string {
    return field
      .replace(UPPERCASE_LETTER_GROUPS_PATTERN, ' $1')
      .replace(FIRST_CHAR_PATTERN, (str) => str.toUpperCase())
      .trim();
  }

  private escapeCsv(value: string): string {
    // Neutralize CSV/spreadsheet formula injection: prefix a single quote when
    // a user-controlled value begins with =, +, -, or @ so Excel/Sheets treats
    // it as text rather than a formula.
    const safeValue = FORMULA_PREFIX_PATTERN.test(value) ? `'${value}` : value;
    if (CSV_SPECIAL_CHARS_PATTERN.test(safeValue)) {
      return `"${safeValue.replace(DOUBLE_QUOTES_PATTERN, '""')}"`;
    }
    return safeValue;
  }

  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async exportVideoStatsCsv(): Promise<string> {
    const fields = ['videoLabel', 'views', 'comments', 'likes', 'platform'];
    return (await this.exportData('csv', fields)) as string;
  }
}
