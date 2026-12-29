import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import type { VoicesQueryDto } from '@api/collections/voices/dto/voices-query.dto';
import { ExternalVoiceCatalogService } from '@api/collections/voices/services/external-voice-catalog.service';
import { VoicesService } from '@api/collections/voices/services/voices.service';
import {
  parseVoiceProviders,
  toLibraryVoiceDocument,
} from '@api/collections/voices/utils/voice-provider.util';
import { brandOrUnbrandedClauses } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { scopedWhere } from '@api/index';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { IngredientCategory } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { TenantIsolationError } from '@libs/prisma/tenant-guard';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';

/** A voice's name is the label of its metadata. */
const VOICE_NAME_INCLUDE = { metadata: true } as const;

@Traced()
@Injectable()
export class VoiceLibraryService {
  constructor(
    private readonly voicesService: VoicesService,
    private readonly externalVoiceCatalogService: ExternalVoiceCatalogService,
  ) {}

  async findAll(
    user: User,
    query: VoicesQueryDto,
    request?: Request,
  ): Promise<AggregatePaginateResult<IngredientDocument>> {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    if (!tenant.organizationId) {
      throw new BadRequestException(
        'An organization is required for this request',
      );
    }
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    try {
      const normalizedSearch = query.search?.trim();
      // BaseQueryDto defaults sort even when no order was requested. Keep
      // the shared catalog alphabetical until the user chooses a date order.
      const explicitSort =
        request?.query?.sort === undefined ? undefined : query.sort;
      const direction =
        explicitSort === 'createdAt: -1'
          ? 'desc'
          : explicitSort === 'createdAt: 1'
            ? 'asc'
            : undefined;
      const sort = query.sort || 'metadata.label: 1, createdAt: -1';
      const where: Record<string, unknown> = scopedWhere(
        tenant.organizationId,
        {
          OR: [
            { isCloned: true },
            { externalVoiceCatalogId: { not: null } },
            { voiceSource: 'imported' },
          ],
          ...(tenant.brandId ? { brandId: tenant.brandId } : {}),
          category: IngredientCategory.VOICE,
        },
      );

      if (query.isDefault !== undefined) {
        where.isDefault = Boolean(query.isDefault);
      }

      if (query.isActive !== undefined) {
        where.isVoiceActive = query.isActive ? { not: false } : false;
      }

      const requestedProviders = parseVoiceProviders(query.providers);
      if (requestedProviders.length > 0) {
        where.voiceProvider = { in: requestedProviders };
      }

      const clauses: Record<string, unknown>[] = brandOrUnbrandedClauses(user);
      where.AND = clauses;

      if (normalizedSearch) {
        clauses.push({
          OR: [
            {
              metadata: {
                label: { contains: normalizedSearch, mode: 'insensitive' },
              },
            },
            {
              externalVoiceId: {
                contains: normalizedSearch,
                mode: 'insensitive',
              },
            },
            // A provider is one of a fixed set, so it is matched by name here.
            {
              voiceProvider: {
                in: requestedProviders.filter((provider) =>
                  provider
                    .toLowerCase()
                    .includes(normalizedSearch.toLowerCase()),
                ),
              },
            },
          ],
        } satisfies Prisma.IngredientWhereInput);
      }

      const ingredientResult = await this.voicesService.findAll(
        {
          include: VOICE_NAME_INCLUDE,
          orderBy: direction
            ? { createdAt: direction === 'asc' ? 1 : -1, id: 1 }
            : handleQuerySort(sort),
          where,
        },
        options,
      );

      // Shared entries have neither a brand nor an organization default.
      if (tenant.brandId || query.isDefault !== undefined) {
        return ingredientResult;
      }

      return await this.appendCatalogVoices(ingredientResult, {
        isActive: query.isActive,
        limit: options.limit,
        page: options.page,
        providers: requestedProviders,
        direction,
        search: normalizedSearch,
      });
    } catch (error: unknown) {
      if (error instanceof TenantIsolationError) {
        throw error;
      }
      throw new HttpException(
        'Failed to find voices',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * The picker lists the org's own voices (clones, imports) first and the
   * platform catalogue after them, as one paginated list. The catalogue is
   * not an ingredient, so its rows continue where the org's rows end rather
   * than being merged into the ingredient query.
   */
  private async appendCatalogVoices(
    ingredientResult: AggregatePaginateResult<IngredientDocument>,
    params: {
      isActive?: boolean;
      limit: number;
      page: number;
      providers: ReturnType<typeof parseVoiceProviders>;
      direction?: 'asc' | 'desc';
      search?: string;
    },
  ): Promise<AggregatePaginateResult<IngredientDocument>> {
    const orgDocs = ingredientResult.docs ?? [];
    const orgTotal = ingredientResult.totalDocs ?? 0;
    const page = Math.max(params.page, 1);
    const offset = (page - 1) * params.limit;

    const catalog = await this.externalVoiceCatalogService.findRange({
      isActive: params.isActive,
      providers: params.providers,
      ...(params.direction && {
        orderBy: [{ createdAt: params.direction }, { id: 'asc' }],
      }),
      search: params.search,
      skip: Math.max(0, offset - orgTotal),
      take: params.limit - orgDocs.length,
    });

    const docs = [
      ...orgDocs,
      ...catalog.docs.map(
        (voice) => toLibraryVoiceDocument(voice) as IngredientDocument,
      ),
    ];
    const totalDocs = orgTotal + catalog.totalDocs;
    const totalPages = Math.max(1, Math.ceil(totalDocs / params.limit));

    return {
      ...ingredientResult,
      docs,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      limit: params.limit,
      nextPage: page < totalPages ? page + 1 : null,
      page,
      pagingCounter: docs.length === 0 ? 0 : offset + 1,
      prevPage: page > 1 ? page - 1 : null,
      totalDocs,
      totalPages,
    };
  }

  async findCloned(
    user: User,
    query: VoicesQueryDto,
    request?: Request,
  ): Promise<AggregatePaginateResult<IngredientDocument>> {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    if (!tenant.organizationId) {
      throw new BadRequestException(
        'An organization is required for this request',
      );
    }
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    try {
      return await this.voicesService.findAll(
        {
          include: VOICE_NAME_INCLUDE,
          orderBy: { createdAt: -1 as const },
          where: scopedWhere(tenant.organizationId, {
            ...(tenant.isOrganizationOverride && tenant.brandId
              ? { brandId: tenant.brandId }
              : {}),
            category: IngredientCategory.VOICE,
            isCloned: true,
            AND: brandOrUnbrandedClauses(user),
          }),
        },
        options,
      );
    } catch (error: unknown) {
      if (error instanceof TenantIsolationError) {
        throw error;
      }
      throw new HttpException(
        'Failed to find cloned voices',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
