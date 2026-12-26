import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateAssetDto } from '@api/collections/assets/dto/create-asset.dto';
import { UpdateAssetDto } from '@api/collections/assets/dto/update-asset.dto';
import type { AssetDocument } from '@api/collections/assets/schemas/asset.schema';
import { buildAssetParentColumns } from '@api/collections/assets/utils/asset-parent.util';
import { ValidationException } from '@api/exceptions/validation.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import { AssetParent } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type AssetCreateInput = CreateAssetDto & {
  /** Server-set provenance marker; never accepted from the request body. */
  origin?: string;
  /** Tenant of a non-organization parent, stamped as `parentOrgId`. */
  parentOrgId?: string;
  userId: string;
};

@Traced()
@Injectable()
export class AssetsService extends BaseService<
  AssetDocument,
  AssetCreateInput,
  UpdateAssetDto
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
  ) {
    super(prisma, 'asset', logger);
  }

  /**
   * The user's own assets that belong to the current organization. An asset
   * names its organization in `parentOrgId`. Older rows do not, so those are
   * matched through their parent, deleted or not. A row with no parent names
   * no organization at all and stays with its user.
   */
  async buildOwnedWhere(user: User): Promise<Prisma.AssetWhereInput> {
    const { organizationId } = user;
    const userId = user.userId ?? user.id;
    // sql-risk-audit: ignore unbounded-read -- one user's own rows without an organization, reduced to their distinct parents; a cap would silently hide assets
    const unstamped = await this.prisma.asset.findMany({
      distinct: ['parentArticleId', 'parentBrandId', 'parentIngredientId'],
      select: {
        parentArticleId: true,
        parentBrandId: true,
        parentIngredientId: true,
      },
      where: {
        NOT: {
          parentArticleId: null,
          parentBrandId: null,
          parentIngredientId: null,
        },
        parentOrgId: null,
        userId,
      },
    });
    const idsOf = (field: keyof (typeof unstamped)[number]) =>
      unstamped.flatMap((row) => row[field] ?? []);
    const select = { id: true } as const;
    const [articles, brands, ingredients] =
      unstamped.length === 0
        ? [[], [], []]
        : await Promise.all([
            this.prisma.article.findMany({
              select,
              where: {
                id: { in: idsOf('parentArticleId') },
                isDeleted: undefined,
                organizationId,
              },
            }),
            this.prisma.brand.findMany({
              select,
              where: {
                id: { in: idsOf('parentBrandId') },
                isDeleted: undefined,
                organizationId,
              },
            }),
            this.prisma.ingredient.findMany({
              select,
              where: {
                id: { in: idsOf('parentIngredientId') },
                isDeleted: undefined,
                organizationId,
              },
            }),
          ]);
    const idIn = (rows: { id: string }[]) => ({ in: rows.map(({ id }) => id) });

    return {
      AND: [
        {
          OR: [
            { parentOrgId: organizationId },
            {
              OR: [
                { parentArticleId: idIn(articles) },
                { parentBrandId: idIn(brands) },
                { parentIngredientId: idIn(ingredients) },
                {
                  parentArticleId: null,
                  parentBrandId: null,
                  parentIngredientId: null,
                },
              ],
              parentOrgId: null,
            },
          ],
        },
      ],
      userId,
    };
  }

  protected override normalizeData(data: unknown) {
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return super.normalizeData(data);
    }

    const normalized = { ...(data as Record<string, unknown>) };
    const parentId = normalized.parentId;
    const parentType = normalized.parentType;
    // The tenant a non-organization parent (a brand) belongs to; kept through
    // the parent-column rebuild below instead of being reset to null.
    const organizationId =
      typeof normalized.parentOrgId === 'string'
        ? normalized.parentOrgId
        : undefined;

    if (parentId !== undefined) {
      if (typeof parentId !== 'string') {
        throw new ValidationException('parentId must be a string');
      }
      if (
        typeof parentType !== 'string' ||
        !Object.values(AssetParent).includes(parentType as AssetParent)
      ) {
        throw new ValidationException(
          'parentType is required when parentId is provided',
        );
      }

      delete normalized.parentId;
      Object.assign(
        normalized,
        buildAssetParentColumns(
          parentType as AssetParent,
          parentId,
          organizationId,
        ),
      );
    }

    return super.normalizeData(normalized);
  }
}
