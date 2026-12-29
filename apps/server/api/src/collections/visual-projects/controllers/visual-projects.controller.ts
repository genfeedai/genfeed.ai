import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { CancelVisualProjectDto } from '@api/collections/visual-projects/dto/cancel-visual-project.dto';
import { CreateVisualProjectDto } from '@api/collections/visual-projects/dto/create-visual-project.dto';
import { ExportVisualProjectDto } from '@api/collections/visual-projects/dto/export-visual-project.dto';
import { QuoteVisualProjectDto } from '@api/collections/visual-projects/dto/quote-visual-project.dto';
import { RetryVisualProjectDto } from '@api/collections/visual-projects/dto/retry-visual-project.dto';
import { ReviseVisualProjectDto } from '@api/collections/visual-projects/dto/revise-visual-project.dto';
import { VisualProjectsService } from '@api/collections/visual-projects/services/visual-projects.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  VisualCodeCatalogSerializer,
  VisualCodeQuoteSerializer,
  VisualProjectSerializer,
} from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';

@ApiTags('visual-projects')
@ApiBearerAuth()
@OrganizationModule('motion')
@Controller('visual-projects')
@UseGuards(RolesGuard)
export class VisualProjectsController {
  constructor(private readonly projects: VisualProjectsService) {}
  @TenantReadPolicy('owner')
  @Get('catalog')
  @ApiKeyReadAccess()
  async catalog(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Query('brandId') brandId?: unknown,
  ) {
    return serializeSingle(req, VisualCodeCatalogSerializer, {
      id: 'visual-code',
      ...(await this.projects.catalog(
        user,
        resolveVisualProjectBrandId(brandId, user.brandId),
      )),
    });
  }
  @RateLimit(RateLimitPresets.quote)
  @Post('quote')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async quote(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: QuoteVisualProjectDto,
  ) {
    return serializeSingle(req, VisualCodeQuoteSerializer, {
      id: 'visual-code-quote',
      ...(await this.projects.quote(user, input)),
    });
  }
  @TenantReadPolicy('owner')
  @Get('projects')
  @ApiKeyReadAccess()
  async list(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Query('brandId') brandId?: unknown,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    return serializeCollection(
      req,
      VisualProjectSerializer,
      await this.projects.list(
        user,
        resolveVisualProjectBrandId(brandId, user.brandId),
        limit === undefined ? 20 : Number(limit),
        cursor,
      ),
    );
  }
  @Post('projects')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async create(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateVisualProjectDto,
  ) {
    return serializeSingle(
      req,
      VisualProjectSerializer,
      await this.projects.create(user, input),
    );
  }
  @TenantReadPolicy('owner')
  @Get(':id')
  @ApiKeyReadAccess()
  async get(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('beforeRevision') before?: string,
    @Query('limit') limit?: string,
  ) {
    return serializeSingle(
      req,
      VisualProjectSerializer,
      await this.projects.get(
        user,
        id,
        before === undefined ? undefined : Number(before),
        limit === undefined ? (before === undefined ? 50 : 20) : Number(limit),
      ),
    );
  }
  @Post(':id/revisions')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async revise(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: ReviseVisualProjectDto,
  ) {
    return serializeSingle(
      req,
      VisualProjectSerializer,
      await this.projects.revise(user, id, input),
    );
  }
  @Post(':id/exports')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async export(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: ExportVisualProjectDto,
  ) {
    return serializeSingle(
      req,
      VisualProjectSerializer,
      await this.projects.export(user, id, input),
    );
  }
  @OrganizationModule('motion', 'cancel')
  @Post(':id/cancel')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async cancel(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: CancelVisualProjectDto,
  ) {
    return serializeSingle(
      req,
      VisualProjectSerializer,
      await this.projects.cancel(user, id, input),
    );
  }
  @Post(':id/retry')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async retry(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: RetryVisualProjectDto,
  ) {
    return serializeSingle(
      req,
      VisualProjectSerializer,
      await this.projects.retry(user, id, input),
    );
  }
  @TenantReadPolicy('owner')
  @Get(':id/revisions/:number/source')
  @ApiKeyReadAccess()
  async source(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('number', ParseIntPipe) number: number,
    @Res() res: Response,
  ) {
    const source = await this.projects.source(user, id, number);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="visual-revision-${number}.tsx"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(source);
  }
}

function resolveVisualProjectBrandId(value: unknown, fallback: string): string {
  if (Array.isArray(value)) {
    throw new BadRequestException({
      detail: 'brandId must be a single string',
      title: 'Bad Request',
    });
  }
  if (typeof value === 'string' && value.length > 0) return value;
  if (
    (value === undefined || value === '') &&
    typeof fallback === 'string' &&
    fallback.length > 0
  )
    return fallback;
  throw new BadRequestException({
    detail: 'brandId is required',
    title: 'Bad Request',
  });
}
