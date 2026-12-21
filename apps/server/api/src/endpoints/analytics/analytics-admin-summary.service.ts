import { hiddenYoutubeNullableWhere } from '@api/action-origin/youtube-app-only.policy';
import { BotsService } from '@api/collections/bots/services/bots.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import type { AnalyticsAdminSummary } from '@api/endpoints/analytics/analytics.types';
import type { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  BotStatus,
  IngredientCategory,
  TargetExecutionState,
  WorkflowStatus,
} from '@genfeedai/contracts';
import { postExecutionStateReadFilter } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  type ISubscriptionsService,
  SUBSCRIPTIONS_SERVICE,
} from '@genfeedai/contracts/interfaces/billing';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class AnalyticsAdminSummaryService {
  constructor(
    private readonly configService: ConfigService,
    private readonly botsService: BotsService,
    private readonly brandsService: BrandsService,
    private readonly ingredientsService: IngredientsService,
    private readonly modelsService: ModelsService,
    private readonly organizationsService: OrganizationsService,
    private readonly postsService: PostsService,
    @Inject(SUBSCRIPTIONS_SERVICE)
    private readonly subscriptionsService: ISubscriptionsService,
    private readonly usersService: UsersService,
    private readonly workflowsService: WorkflowsService,
  ) {}

  async getSummary(
    query: Partial<BaseQueryDto> = {},
  ): Promise<AnalyticsAdminSummary> {
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const [
      totalSubscriptions,
      totalUsers,
      totalPosts,
      totalBrands,
      totalVideos,
      totalImages,
      totalOrganizations,
      activeWorkflows,
      activeBots,
      totalModels,
      pendingPosts,
    ] = await Promise.all([
      this.subscriptionsService.findAll(
        { where: { isDeleted: false } },
        options,
      ),
      this.usersService.findAll({ where: { isDeleted: false } }, options),
      this.postsService.findAll(
        {
          where: {
            isDeleted: false,
            ...hiddenYoutubeNullableWhere('youtube'),
          },
        },
        options,
      ),
      this.brandsService.findAll({ where: { isDeleted: false } }, options),
      this.ingredientsService.findAll(
        {
          where: {
            category: IngredientCategory.VIDEO,
          },
        },
        options,
      ),
      this.ingredientsService.findAll(
        {
          where: {
            category: IngredientCategory.IMAGE,
          },
        },
        options,
      ),
      this.organizationsService.findAll(
        { where: { isDeleted: false, ...this.excludeInternalOrganizations() } },
        options,
      ),
      this.workflowsService.findAll(
        { where: { isDeleted: false, status: WorkflowStatus.ACTIVE } },
        options,
      ),
      this.botsService.findAll(
        { where: { isDeleted: false, status: BotStatus.ACTIVE } },
        options,
      ),
      this.modelsService.findAll({ where: { isDeleted: false } }, options),
      this.postsService.findAll(
        {
          where: {
            isDeleted: false,
            ...hiddenYoutubeNullableWhere('youtube'),
            ...postExecutionStateReadFilter(TargetExecutionState.PUBLISHING),
          },
        },
        options,
      ),
    ]);

    return {
      activeBots: this.extractTotal(activeBots),
      activeWorkflows: this.extractTotal(activeWorkflows),
      monthlyGrowth: 0,
      pendingPosts: this.extractTotal(pendingPosts),
      recentActivities: 0,
      totalBrands: this.extractTotal(totalBrands),
      totalCredentialsConnected: 0,
      totalCredits: 0,
      totalImages: this.extractTotal(totalImages),
      totalModels: this.extractTotal(totalModels),
      totalOrganizations: this.extractTotal(totalOrganizations),
      totalPosts: this.extractTotal(totalPosts),
      totalSubscriptions: this.extractTotal(totalSubscriptions),
      totalUsers: this.extractTotal(totalUsers),
      totalVideos: this.extractTotal(totalVideos),
      totalViews: 0,
      viewsGrowth: 0,
    };
  }

  /**
   * Drops the internal, demo and system organizations the platform runs
   * itself on, so the organization count only reflects real accounts. It is the
   * same list analytics uses to tag internal traffic.
   */
  private excludeInternalOrganizations(): { id?: { notIn: string[] } } {
    const internalIds = String(
      this.configService.get('POSTHOG_INTERNAL_ORGANIZATION_IDS') || '',
    )
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);

    return internalIds.length > 0 ? { id: { notIn: internalIds } } : {};
  }

  private extractTotal(result: unknown): number {
    if (!result || typeof result !== 'object') {
      return 0;
    }

    const counts = result as { total?: unknown; totalDocs?: unknown };
    if (typeof counts.total === 'number') {
      return counts.total;
    }

    return typeof counts.totalDocs === 'number' ? counts.totalDocs : 0;
  }
}
