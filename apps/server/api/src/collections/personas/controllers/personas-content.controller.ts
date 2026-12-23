import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { GeneratePersonaContentPlanDto } from '@api/collections/personas/dto/generate-persona-content-plan.dto';
import { PublishPersonaContentDto } from '@api/collections/personas/dto/publish-persona-content.dto';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type { ITenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.types';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { InputValidationUtil } from '@api/helpers/utils/input-validation/input-validation.util';
import { serializeCollection } from '@api/helpers/utils/response/response.util';
import { PersonaContentPlanService } from '@api/services/persona-content/persona-content-plan.service';
import { PersonaPublisherService } from '@api/services/persona-content/persona-publisher.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { PostSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Controller('personas')
@UseGuards(RolesGuard)
export class PersonasContentController {
  constructor(
    private readonly loggerService: LoggerService,
    private readonly personaContentPlanService: PersonaContentPlanService,
    private readonly personaPublisherService: PersonaPublisherService,
    private readonly postsService: PostsService,
  ) {}

  private resolvePersonaContext(
    user: User,
    personaId: string,
    readScope?: ITenantReadScope,
  ) {
    return {
      brandId: EntityIdUtil.validate(
        (readScope ? readScope.brandId : user.brandId) ?? '',
        'brandId',
      ),
      organizationId: EntityIdUtil.validate(
        readScope?.organizationId ?? user.organizationId,
        'organizationId',
      ),
      personaId: EntityIdUtil.validate(personaId, 'personaId'),
      user,
      userId: InputValidationUtil.validateString(
        user.userId ?? user.id,
        'userId',
        {
          sanitize: false,
        },
      ),
    };
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':id/content-plan')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @HttpCode(HttpStatus.OK)
  async generateContentPlan(
    @Param('id') id: string,
    @Body() body: GeneratePersonaContentPlanDto,
    @CurrentUser() user: User,
  ) {
    try {
      const context = this.resolvePersonaContext(user, id);

      const input = {
        brandId: EntityIdUtil.validate(context.brandId, 'brandId'),
        credentialId: body.credentialId,
        days: body.days ?? 1,
        organizationId: context.organizationId,
        personaId: context.personaId,
        userId: context.userId,
      };

      const plan =
        await this.personaContentPlanService.generateContentPlan(input);

      if (body.credentialId) {
        const created = await this.personaContentPlanService.createDraftPosts(
          input,
          plan.entries,
        );

        return {
          data: { ...plan, draftsCreated: created },
        };
      }

      return { data: plan };
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'generateContentPlan',
      );
    }
  }

  @AssignedBrandsOnly()
  @Post(':id/publish')
  @RequiredScopes(
    ApiKeyScope.POSTS_SCHEDULE,
    ApiKeyScope.POSTS_PUBLISH,
    ApiKeyScope.ADMIN,
  )
  @OrganizationModule('publishing')
  @HttpCode(HttpStatus.OK)
  async publish(
    @Param('id') id: string,
    @Body() body: PublishPersonaContentDto,
    @CurrentUser() user: User,
  ) {
    try {
      const context = this.resolvePersonaContext(user, id);
      const result = await this.personaPublisherService.publishToAll({
        brandId: EntityIdUtil.validate(context.brandId, 'brandId'),
        category: body.category,
        description: body.description,
        ingredientIds: body.ingredientIds,
        organizationId: context.organizationId,
        personaId: context.personaId,
        scheduledDate: body.scheduledDate
          ? new Date(body.scheduledDate)
          : undefined,
        userId: context.userId,
      });

      return { data: result };
    } catch (error) {
      return ErrorResponse.handle(error, this.loggerService, 'publish');
    }
  }

  @TenantReadPolicy('selected')
  @Get(':id/posts')
  async getPersonaPosts(
    @Req() request: Request,
    @Param('id') id: string,
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @CurrentUser() user: User,
  ) {
    try {
      const context = this.resolvePersonaContext(
        user,
        id,
        resolveTenantReadScope(user),
      );
      const posts = await this.postsService.findAll(
        {
          isDeleted: false,
          organizationId: context.organizationId,
          personaId: context.personaId,
          ...brandRestrictionWhere(user),
        },
        { limit: Number(limit), page: Number(page) },
      );

      return serializeCollection(
        request,
        PostSerializer,
        posts as unknown as { docs: unknown[]; [key: string]: unknown },
      );
    } catch (error) {
      return ErrorResponse.handle(error, this.loggerService, 'getPersonaPosts');
    }
  }
}
