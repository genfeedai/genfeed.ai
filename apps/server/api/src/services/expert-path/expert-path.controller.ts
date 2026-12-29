import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type { ITenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.types';
import {
  API_KEY_BRAND_EDIT_SCOPES,
  API_KEY_CONTENT_GENERATION_SCOPES,
} from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ReviewFirstSystemItemDto } from '@api/services/expert-path/dto/review-first-system-item.dto';
import { ExpertFirstSystemService } from '@api/services/expert-path/services/expert-first-system.service';
import { ExpertPathService } from '@api/services/expert-path/services/expert-path.service';
import { ExpertPositioningService } from '@api/services/expert-path/services/expert-positioning.service';
import type { IExpertPathStatus } from '@genfeedai/contracts/interfaces';
import {
  ContentPlanItemSerializer,
  ContentPlanSerializer,
} from '@genfeedai/serializers';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * Expert Path surface for a brand: status, positioning regeneration, and the
 * first content system with per-item review.
 */
@AutoSwagger()
@Controller('brands/:brandId/expert-path')
export class ExpertPathController {
  constructor(
    private readonly expertPathService: ExpertPathService,
    private readonly expertPositioningService: ExpertPositioningService,
    private readonly expertFirstSystemService: ExpertFirstSystemService,
  ) {}

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  getStatus(
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
  ): Promise<IExpertPathStatus> {
    return this.expertPathService.getStatus(
      this.requireOrg(user, resolveTenantReadScope(user)),
      brandId,
    );
  }

  /** Re-score stored positioning answers and refresh the harness draft. */
  @Post('positioning/profile')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async regeneratePositioning(
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
  ) {
    const { profile, score } =
      await this.expertPositioningService.generateDraft({
        brandId,
        organizationId: this.requireOrg(user),
        userId: this.requireUser(user),
      });
    return { harnessProfileId: profile.id, score };
  }

  @Post('first-system')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async generateFirstSystem(
    @Req() req: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
  ) {
    const { items, plan, provenance } =
      await this.expertFirstSystemService.generate({
        brandId,
        organizationId: this.requireOrg(user),
        userId: this.requireUser(user),
      });
    return {
      items: serializeCollection(req, ContentPlanItemSerializer, {
        docs: items,
      }),
      plan: serializeSingle(req, ContentPlanSerializer, plan),
      provenance,
    };
  }

  /** The current first content system plan and its items, for review. */
  @TenantReadPolicy('selected')
  @Get('first-system')
  @ApiKeyReadAccess()
  async getFirstSystem(
    @Req() req: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
  ) {
    const result = await this.expertFirstSystemService.getCurrentPlan(
      this.requireOrg(user, resolveTenantReadScope(user)),
      brandId,
    );
    if (!result) {
      return { items: null, plan: null };
    }
    return {
      items: serializeCollection(req, ContentPlanItemSerializer, {
        docs: result.items,
      }),
      plan: serializeSingle(req, ContentPlanSerializer, result.plan),
    };
  }

  @Patch('first-system/:planId/items/:itemId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async reviewFirstSystemItem(
    @Req() req: Request,
    @Param('brandId') brandId: string,
    @Param('planId') planId: string,
    @Param('itemId') itemId: string,
    @Body() dto: ReviewFirstSystemItemDto,
    @CurrentUser() user: User,
  ) {
    const { item } = await this.expertFirstSystemService.applyItemAction({
      action: dto.action,
      brandId,
      itemId,
      organizationId: this.requireOrg(user),
      planId,
      ...(dto.prompt !== undefined ? { prompt: dto.prompt } : {}),
      ...(dto.topic !== undefined ? { topic: dto.topic } : {}),
      userId: this.requireUser(user),
    });
    return serializeSingle(req, ContentPlanItemSerializer, item);
  }

  private requireOrg(user: User, readScope?: ITenantReadScope): string {
    const organizationId = (
      readScope?.organizationId ?? user.organizationId
    )?.toString();
    if (!organizationId) {
      throw new ForbiddenException('Organization context is required');
    }
    return organizationId;
  }

  private requireUser(user: User): string {
    const userId = (user.userId ?? user.id)?.toString();
    if (!userId) {
      throw new ForbiddenException('User context is required');
    }
    return userId;
  }
}
