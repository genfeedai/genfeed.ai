import {
  assertPlatformAvailable,
  withoutHiddenYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { analyticsPostPeriodSql } from '@api/endpoints/analytics/analytics-period-sql';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  fromPrismaCredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ANALYTICS_EXPORT_FIELDS,
  type ExportPostData,
  type ExportRowData,
  type ProcessedExportData,
} from './analytics.types';

const UPPERCASE_LETTER_GROUPS_PATTERN = /([A-Z])/g;
const FIRST_CHAR_PATTERN = /^./;
const FORMULA_PREFIX_PATTERN = /^[=+\-@]/;
const CSV_SPECIAL_CHARS_PATTERN = /[",\n]/;
const DOUBLE_QUOTES_PATTERN = /"/g;

const MAX_ANALYTICS_EXPORT_ROWS = 5_000;
const MAX_ANALYTICS_EXPORT_RANGE_DAYS = 366;
export interface AnalyticsExportScope {
  readonly brandId?: string;
  readonly endDate?: string;
  readonly organizationId: string;
  readonly platform?: string;
  readonly postId?: string;
  readonly startDate?: string;
}

interface PostGains {
  platform: string;
  postId: string;
  totalViews: bigint | null;
  totalLikes: bigint | null;
  totalComments: bigint | null;
}

function counter(value: bigint | null | undefined): number | undefined {
  return value == null ? undefined : Number(value);
}

@Traced()
@Injectable()
export class AnalyticsExportService {
  constructor(
    private readonly postsService: PostsService,
    private readonly prisma: PrismaService,
  ) {}

  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async exportData(
    format: 'csv' | 'xlsx',
    fields: string[],
    scope: AnalyticsExportScope,
  ): Promise<Buffer | string> {
    if (
      fields.length === 0 ||
      fields.some((field) => !ANALYTICS_EXPORT_FIELDS.has(field))
    ) {
      throw new BadRequestException('Invalid analytics export fields');
    }
    const data = await this.getExportData(
      scope,
      fields.some((field) => ['views', 'likes', 'comments'].includes(field)),
    );

    if (format === 'csv') {
      return this.generateCsv(data, fields);
    } else {
      return this.generateXlsx(data, fields);
    }
  }

  private async getExportData(
    scope: AnalyticsExportScope,
    includeMetrics: boolean,
  ): Promise<ProcessedExportData[]> {
    assertPlatformAvailable(scope.platform);
    const range = this.getPublicationDateFilter(scope);
    const result = await this.postsService.findAll(
      {
        include: { credential: { select: { platform: true } } },
        where: scopedWhere(scope.organizationId, {
          ...PUBLISHED_AND_LIVE_WHERE,
          ...(scope.brandId && { brandId: scope.brandId }),
          ...(scope.platform && { platform: scope.platform }),
          ...(scope.postId && { id: scope.postId }),
          ...(scope.startDate || scope.endDate
            ? {
                OR: [
                  { publicationDate: range },
                  { publicationDate: null, publishedAt: range },
                ],
              }
            : {}),
        }),
      },
      {
        limit: MAX_ANALYTICS_EXPORT_ROWS,
        pagination: false,
        sort: { publicationDate: -1 },
      },
    );
    const docs = withoutHiddenYoutube(
      withoutHiddenYoutube(
        result.docs as unknown as ExportPostData[],
        (post) => post.platform,
      ),
      (post) => post.credential?.platform,
    );

    const gains =
      includeMetrics && docs.length
        ? await this.readPeriodGains(
            scope,
            range,
            docs.map((post) => post.id),
          )
        : new Map<string, PostGains>();

    return docs.map((pub) => {
      const platform =
        pub.platform ??
        fromPrismaCredentialPlatform(pub.credential?.platform) ??
        '';
      const stats = gains.get(
        `${pub.id}:${toPrismaCredentialPlatform(platform) ?? platform}`,
      );

      return {
        comments: counter(stats?.totalComments),
        createdAt: pub.createdAt,
        description: pub.description,
        extension: pub.metadata?.extension || '',
        id: pub.id,
        isRepeat: pub.isRepeat,
        likes: counter(stats?.totalLikes),
        maxRepeats: pub.maxRepeats || 0,
        model: pub.metadata?.model || '',
        platform,
        publicationDate: pub.publicationDate ?? pub.publishedAt,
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
        videoLabel: pub.metadata?.label || pub.label || '',
        views: counter(stats?.totalViews),
      };
    });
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

  // Use the same baseline, counter resets and duplicate handling as Top Content.
  // Limit the result after identity resolution so a duplicate can supply a baseline.
  private async readPeriodGains(
    scope: AnalyticsExportScope,
    range: Record<string, Date>,
    postIds: string[],
  ): Promise<Map<string, PostGains>> {
    const period = analyticsPostPeriodSql({
      startDate: range.gte ?? new Date(0),
      endDate: range.lte ?? new Date(),
      platformFilter: scope.platform
        ? Prisma.sql`AND "platform"::text = ${toPrismaCredentialPlatform(scope.platform) ?? scope.platform}`
        : Prisma.empty,
      orgFilter: Prisma.sql`AND "organizationId" = ${scope.organizationId}`,
      brandFilter: scope.brandId
        ? Prisma.sql`AND "brandId" = ${scope.brandId}`
        : Prisma.empty,
    });
    const query = Prisma.sql`
        ${period}
        SELECT g."postId", g.platform, g."totalViews", g."totalLikes", g."totalComments"
        FROM post_gains g
        WHERE g."postId" = ANY(${postIds}::text[])
      `;
    // The shared period query applies brandLimitSql to observations even when
    // no brand was selected. The post IDs also come from a brand-limited read.
    const rows = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<PostGains[]>(query),
    );
    return new Map(rows.map((row) => [`${row.postId}:${row.platform}`, row]));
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
}
