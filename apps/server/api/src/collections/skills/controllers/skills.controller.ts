import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  CreateSkillDto,
  CustomizeSkillDto,
  UpdateSkillDto,
} from '@api/collections/skills/dto/skill.dto';
import { SkillsQueryDto } from '@api/collections/skills/dto/skills-query.dto';
import { SkillLibraryService } from '@api/collections/skills/services/skill-library.service';
import { SkillsService } from '@api/collections/skills/services/skills.service';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { resolvePageWindow } from '@api/helpers/dto/pagination-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { buildPaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import type { SkillSurface } from '@genfeedai/contracts';
import { ApiKeyScope } from '@genfeedai/contracts';
import { parseSkillSurface } from '@genfeedai/helpers';
import { SkillSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@Controller()
@UseGuards(RolesGuard)
export class SkillsController {
  constructor(
    private readonly skillsService: SkillsService,
    private readonly skillLibrary: SkillLibraryService,
  ) {}

  @TenantReadPolicy('selected')
  @Get('skills')
  @ApiKeyReadAccess()
  async listSkills(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query() query: SkillsQueryDto = new SkillsQueryDto(),
  ) {
    const originalOrganization = this.requireOrganizationId(user);
    const scope = resolveTenantReadScope({
      organizationId: originalOrganization,
      brandId: user.brandId,
    });
    const organization = scope.organizationId;
    const actor = {
      ...this.actor(user),
      organizationId: organization,
      brandId: scope.brandId,
    };
    const visible = await this.skillLibrary.present(
      actor,
      await this.skillsService.listAllForOrg(
        organization,
        {
          isDefault: query.isDefault,
          modality: query.modality,
          runsOn: query.runsOn,
          search: query.q,
          source: query.source,
          stage: query.stage,
          surface: this.parseSurfaceFilter(query.surface),
        },
        actor.userId,
      ),
    );
    const { limit, page, skip } = resolvePageWindow(query);

    return serializeCollection(
      req,
      SkillSerializer,
      buildPaginatedResult(
        visible.slice(skip, skip + limit),
        visible.length,
        page,
        limit,
      ),
    );
  }

  @TenantReadPolicy('selected')
  @Get('skills/:slug')
  @ApiKeyReadAccess()
  async getSkill(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('slug') idOrSlug: string,
  ) {
    const organization = resolveTenantReadScope({
      organizationId: this.requireOrganizationId(user),
      brandId: user.brandId,
    }).organizationId;
    const actor = {
      ...this.actor(user),
      organizationId: organization,
      brandId: resolveTenantReadScope(user).brandId,
    };
    const found = await this.skillsService.getSkillById(
      organization,
      idOrSlug,
      actor.userId,
    );
    if (!found) {
      throw new HttpException(
        { detail: 'Skill not found', title: 'Not Found' },
        HttpStatus.NOT_FOUND,
      );
    }
    const [visible] = await this.skillLibrary.present(actor, [found]);
    if (!visible) {
      throw new HttpException(
        { detail: 'Skill not found', title: 'Not Found' },
        HttpStatus.NOT_FOUND,
      );
    }

    return serializeSingle(req, SkillSerializer, visible);
  }

  @Post('skills')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async createSkill(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Body() body: CreateSkillDto,
  ) {
    const organization = this.requireOrganizationId(user);
    await this.skillLibrary.assertCanCreateOwned(
      this.actor(user),
      'organization',
    );
    const data = await this.skillsService.createSkill(organization, body);

    return serializeSingle(req, SkillSerializer, data);
  }

  @Post('skills/:id/customize')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async customizeSkill(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: CustomizeSkillDto,
  ) {
    const organization = this.requireOrganizationId(user);
    await this.skillLibrary.assertCanCreateOwned(
      this.actor(user),
      'organization',
    );
    const data = await this.skillsService.customizeSkill(
      organization,
      id,
      body,
    );

    return serializeSingle(req, SkillSerializer, data);
  }

  @Patch('skills/:id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async updateSkill(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: UpdateSkillDto,
  ) {
    const organization = this.requireOrganizationId(user);
    const actor = this.actor(user);
    const existing = await this.skillsService.getSkillById(
      organization,
      id,
      actor.userId,
    );
    if (!existing) {
      throw new HttpException(
        { detail: 'Skill not found', title: 'Not Found' },
        HttpStatus.NOT_FOUND,
      );
    }
    await this.skillLibrary.assertCanEdit(actor, String(existing.id));
    const data = await this.skillsService.updateSkill(
      organization,
      String(existing.id),
      body,
      actor.userId,
    );

    return serializeSingle(req, SkillSerializer, data);
  }

  /**
   * An unknown `?surface=` is rejected rather than ignored: silently returning
   * the whole catalog would look like a surface with no skills of its own.
   */
  private parseSurfaceFilter(surface?: string): SkillSurface | undefined {
    if (surface === undefined || surface === '') {
      return undefined;
    }

    const parsed = parseSkillSurface(surface);

    if (!parsed) {
      throw new HttpException(
        {
          detail: `Unknown skill surface "${surface}"`,
          title: 'Bad Request',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    return parsed;
  }

  private actor(user: User) {
    return {
      brandId: user.brandId,
      organizationId: this.requireOrganizationId(user),
      userId: user.userId,
    };
  }

  private requireOrganizationId(user: User): string {
    const organizationId = user.organizationId?.toString();

    if (!organizationId) {
      throw new HttpException(
        {
          detail: 'Organization context is required',
          title: 'Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    return organizationId;
  }
}
