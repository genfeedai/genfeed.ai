import { hiddenYoutubeNullableWhere } from '@api/action-origin/youtube-app-only.policy';
import type { CampaignPostsDto } from '@api/collections/campaigns/dto/campaign-action.dto';
import type { CampaignsQueryDto } from '@api/collections/campaigns/dto/campaigns-query.dto';
import type { CreateCampaignDto } from '@api/collections/campaigns/dto/create-campaign.dto';
import type { UpdateCampaignDto } from '@api/collections/campaigns/dto/update-campaign.dto';
import {
  campaignItemOutcome,
  toCampaign,
} from '@api/collections/campaigns/services/campaign.utils';
import { assertCampaignAssets } from '@api/collections/campaigns/services/campaign-assets.util';
import { isPrismaUniqueConstraintError } from '@api/collections/shared/slug-allocation.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { buildSearchWhere } from '@api/helpers/utils/search-where/search-where.util';
import { handleAllowedQuerySort } from '@api/helpers/utils/sort/sort.util';
import { type AggregatePaginateResult, scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ContentCampaignItemOutcomeStatus,
  ContentCampaignLifecycleAction,
  ContentCampaignStatus,
} from '@genfeedai/contracts';
import type {
  ICampaign,
  ICampaignLifecycleItemOutcome,
  ICampaignLifecycleResult,
} from '@genfeedai/contracts/interfaces';
import type { Campaign, Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';

/** Columns the campaigns list can be ordered by. */
const CAMPAIGN_SORT_FIELDS = [
  'createdAt',
  'name',
  'objective',
  'startDate',
  'status',
] as const;

/** The requested order, then newest first, so rows with equal values keep a stable page order. */
function toCampaignOrderBy(
  sort: string | undefined,
): Prisma.CampaignOrderByWithRelationInput[] {
  const requested = handleAllowedQuerySort(sort, CAMPAIGN_SORT_FIELDS);
  return [
    ...Object.entries(requested).map(
      ([field, direction]) =>
        ({
          [field]: direction === 1 ? 'asc' : 'desc',
        }) as Prisma.CampaignOrderByWithRelationInput,
    ),
    { createdAt: 'desc' },
    { id: 'desc' },
  ];
}

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;

@Traced()
@Injectable()
export class CampaignsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    organizationId: string,
    query: CampaignsQueryDto,
  ): Promise<AggregatePaginateResult<ICampaign>> {
    const page = query.page ?? DEFAULT_PAGE;
    const limit = query.limit ?? DEFAULT_LIMIT;
    const where = scopedWhere(organizationId, {
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.status
        ? { status: query.status }
        : query.includeArchived
          ? {}
          : { status: { not: ContentCampaignStatus.ARCHIVED } }),
      ...(query.userId ? { userId: query.userId } : {}),
      ...buildSearchWhere(query.search, {
        columns: ['name', 'objective', 'brief'],
      }),
    });

    const [rows, totalDocs] = await Promise.all([
      this.prisma.campaign.findMany({
        orderBy: toCampaignOrderBy(query.sort),
        skip: (page - 1) * limit,
        take: limit,
        where,
      }),
      this.prisma.campaign.count({ where }),
    ]);
    const totalPages = Math.max(1, Math.ceil(totalDocs / limit));

    return {
      docs: rows.map(toCampaign),
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      limit,
      nextPage: page < totalPages ? page + 1 : null,
      page,
      pagingCounter: (page - 1) * limit + 1,
      prevPage: page > 1 ? page - 1 : null,
      totalDocs,
      totalPages,
    };
  }

  async getOne(
    organizationId: string,
    id: string,
    brandId?: string,
  ): Promise<ICampaign> {
    return toCampaign(await this.requireCampaign(organizationId, id, brandId));
  }

  async create(
    organizationId: string,
    userId: string,
    dto: CreateCampaignDto,
  ): Promise<ICampaign> {
    await this.assertBrand(organizationId, dto.brandId);

    await assertCampaignAssets(
      this.prisma,
      organizationId,
      dto.brandId,
      dto.assetIds ?? [],
    );

    const data = {
      assetIds: dto.assetIds ?? [],
      audience: dto.audience ?? null,
      tone: dto.tone ?? null,
      creativeDirection: dto.creativeDirection ?? null,
      brandId: dto.brandId,
      brief: dto.brief ?? null,
      endDate: dto.endDate ? new Date(dto.endDate) : null,
      idempotencyKey: dto.idempotencyKey ?? null,
      isDeleted: false,
      name: dto.name,
      objective: dto.objective ?? null,
      organizationId,
      startDate: dto.startDate ? new Date(dto.startDate) : null,
      status: dto.status ?? ContentCampaignStatus.DRAFT,
      userId,
    };

    try {
      return toCampaign(await this.prisma.campaign.create({ data }));
    } catch (error: unknown) {
      if (!dto.idempotencyKey || !isPrismaUniqueConstraintError(error)) {
        throw error;
      }
      const winner = await this.findIdempotentCampaign(
        organizationId,
        dto.brandId,
        dto.idempotencyKey,
      );
      if (!winner) {
        throw error;
      }
      return winner;
    }
  }

  async findIdempotentCampaign(
    organizationId: string,
    brandId: string,
    idempotencyKey: string,
  ): Promise<ICampaign | null> {
    const existing = await this.prisma.campaign.findFirst({
      where: scopedWhere(organizationId, { idempotencyKey }),
    });
    if (existing) {
      if (existing.brandId !== brandId) {
        throw new BadRequestException(
          'Campaign request belongs to another brand',
        );
      }
      return toCampaign(existing);
    }
    const deleted = await this.prisma.campaign.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { idempotencyKey, isDeleted: true }),
    });
    if (deleted) {
      throw new ConflictException(
        'This campaign request was deleted. Start a new campaign with a new request key.',
      );
    }
    return null;
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateCampaignDto,
    brandId?: string,
  ): Promise<ICampaign> {
    const existing = await this.requireCampaign(organizationId, id, brandId);
    if (dto.brandId && dto.brandId !== existing.brandId) {
      if ((existing.assetIds?.length ?? 0) > 0) {
        throw new BadRequestException(
          'Remove campaign assets before changing its brand.',
        );
      }
      await this.assertBrand(organizationId, dto.brandId);
      await this.assertBrandChangeAllowed(organizationId, id);
    }

    await assertCampaignAssets(
      this.prisma,
      organizationId,
      dto.brandId ?? existing.brandId,
      dto.assetIds ?? [],
    );
    const updated = await this.prisma.campaign.update({
      data: {
        ...(dto.assetIds !== undefined ? { assetIds: dto.assetIds } : {}),
        ...(dto.audience !== undefined ? { audience: dto.audience } : {}),
        ...(dto.tone !== undefined ? { tone: dto.tone } : {}),
        ...(dto.creativeDirection !== undefined
          ? { creativeDirection: dto.creativeDirection }
          : {}),
        ...(dto.brandId !== undefined ? { brandId: dto.brandId } : {}),
        ...(dto.brief !== undefined ? { brief: dto.brief ?? null } : {}),
        ...(dto.endDate !== undefined
          ? { endDate: dto.endDate ? new Date(dto.endDate) : null }
          : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.objective !== undefined
          ? { objective: dto.objective ?? null }
          : {}),
        ...(dto.startDate !== undefined
          ? { startDate: dto.startDate ? new Date(dto.startDate) : null }
          : {}),
      },
      where: scopedWhere(organizationId, {
        id,
        brandId: existing.brandId,
        ...(dto.brandId && dto.brandId !== existing.brandId
          ? { assetIds: { equals: existing.assetIds ?? [] } }
          : {}),
      }),
    });
    return toCampaign(updated);
  }

  async archive(organizationId: string, id: string): Promise<ICampaign> {
    return this.setStatus(organizationId, id, ContentCampaignStatus.ARCHIVED);
  }

  async restore(
    organizationId: string,
    id: string,
    status?: ContentCampaignStatus,
  ): Promise<ICampaign> {
    return this.setStatus(
      organizationId,
      id,
      status ?? ContentCampaignStatus.DRAFT,
    );
  }

  /**
   * Soft delete only. Posts and post groups keep their `campaignId` — a
   * removed campaign never cascades into published or scheduled work.
   */
  async remove(organizationId: string, id: string): Promise<ICampaign> {
    await this.requireCampaign(organizationId, id);
    const removed = await this.prisma.campaign.update({
      data: { isDeleted: true },
      where: scopedWhere(organizationId, { id }),
    });
    return toCampaign(removed);
  }

  async assignPosts(
    organizationId: string,
    id: string,
    dto: CampaignPostsDto,
  ): Promise<ICampaignLifecycleResult> {
    return this.mutateMembership(
      organizationId,
      id,
      dto.postIds,
      ContentCampaignLifecycleAction.ASSIGN,
    );
  }

  async unassignPosts(
    organizationId: string,
    id: string,
    dto: CampaignPostsDto,
  ): Promise<ICampaignLifecycleResult> {
    return this.mutateMembership(
      organizationId,
      id,
      dto.postIds,
      ContentCampaignLifecycleAction.UNASSIGN,
    );
  }

  private async mutateMembership(
    organizationId: string,
    id: string,
    postIds: string[],
    action: ContentCampaignLifecycleAction,
  ): Promise<ICampaignLifecycleResult> {
    const campaign = await this.requireCampaign(organizationId, id);
    const uniqueIds = [...new Set(postIds)];
    const rows = await this.prisma.post.findMany({
      select: { groupId: true, id: true },
      where: scopedWhere(organizationId, {
        brandId: campaign.brandId,
        id: { in: uniqueIds },
        ...hiddenYoutubeNullableWhere('youtube'),
      }),
    });
    const found = new Map(rows.map((row) => [row.id, row]));
    const items: ICampaignLifecycleItemOutcome[] = uniqueIds.map((postId) => {
      if (found.has(postId)) {
        return campaignItemOutcome({
          id: postId,
          status: ContentCampaignItemOutcomeStatus.SUCCEEDED,
        });
      }
      return campaignItemOutcome({
        id: postId,
        reason: "Post is unavailable in this campaign's brand",
        retryable: true,
        status: ContentCampaignItemOutcomeStatus.INELIGIBLE,
      });
    });
    const ownedIds = uniqueIds.filter((postId) => found.has(postId));
    if (ownedIds.length > 0) {
      const isAssign = action === ContentCampaignLifecycleAction.ASSIGN;
      const ownedRows = rows.filter((row) => ownedIds.includes(row.id));
      const groupIds = [
        ...new Set(
          ownedRows
            .map((row) => row.groupId)
            .filter((groupId): groupId is string => Boolean(groupId)),
        ),
      ];
      const standaloneIds = ownedRows
        .filter((row) => !row.groupId)
        .map((row) => row.id);
      await this.prisma.$transaction(async (tx) => {
        if (standaloneIds.length > 0) {
          await tx.post.updateMany({
            data: { campaignId: isAssign ? campaign.id : null },
            where: scopedWhere(organizationId, {
              brandId: campaign.brandId,
              ...(isAssign ? {} : { campaignId: campaign.id }),
              id: { in: standaloneIds },
            }),
          });
        }
        if (groupIds.length > 0) {
          await tx.post.updateMany({
            data: { campaignId: isAssign ? campaign.id : null },
            where: scopedWhere(organizationId, {
              brandId: campaign.brandId,
              ...(isAssign ? {} : { campaignId: campaign.id }),
              groupId: { in: groupIds },
            }),
          });
          const updatedGroups = await tx.postGroup.updateMany({
            data: { campaignId: isAssign ? campaign.id : null },
            where: scopedWhere(organizationId, {
              brandId: campaign.brandId,
              ...(isAssign ? {} : { campaignId: campaign.id }),
              id: { in: groupIds },
            }),
          });
          if (updatedGroups.count !== groupIds.length) {
            throw new BadRequestException(
              'Every selected post must belong to a release in the campaign brand.',
            );
          }
        }
      });
    }

    return {
      action,
      campaign: toCampaign(campaign),
      id: campaign.id,
      items,
    };
  }

  private async assertBrandChangeAllowed(
    organizationId: string,
    campaignId: string,
  ): Promise<void> {
    const membership = await this.prisma.campaign.findFirst({
      select: {
        _count: {
          select: {
            paidActivations: true,
            postGroups: true,
            posts: true,
          },
        },
      },
      where: scopedWhere(organizationId, { id: campaignId }),
    });
    const count = membership?._count;
    if (count && count.posts + count.postGroups + count.paidActivations > 0) {
      throw new BadRequestException(
        'A campaign with existing content or paid activations cannot change brands.',
      );
    }
  }

  private async setStatus(
    organizationId: string,
    id: string,
    status: ContentCampaignStatus,
  ): Promise<ICampaign> {
    await this.requireCampaign(organizationId, id);
    const updated = await this.prisma.campaign.update({
      data: { status },
      where: scopedWhere(organizationId, { id }),
    });
    return toCampaign(updated);
  }

  private async requireCampaign(
    organizationId: string,
    id: string,
    brandId?: string,
  ): Promise<Campaign> {
    const campaign = await this.prisma.campaign.findFirst({
      where: scopedWhere(organizationId, {
        id,
        ...(brandId ? { brandId } : {}),
      }),
    });
    if (!campaign) {
      throw new NotFoundException('Campaign', id);
    }
    return campaign;
  }

  private async assertBrand(
    organizationId: string,
    brandId: string,
  ): Promise<void> {
    const brand = await this.prisma.brand.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { id: brandId }),
    });
    if (!brand) {
      throw new NotFoundException('Brand', brandId);
    }
  }
}
