import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import {
  ExtendContentPreviewDto,
  MintContentPreviewDto,
} from '@api/endpoints/admin/warmup-accounts/dto/content-preview.dto';
import { CreateWarmupAccountDto } from '@api/endpoints/admin/warmup-accounts/dto/create-warmup-account.dto';
import { PrepareWarmupAccountDto } from '@api/endpoints/admin/warmup-accounts/dto/prepare-warmup-account.dto';
import { AdminWarmupAccountsService } from '@api/endpoints/admin/warmup-accounts/warmup-accounts.service';
import { WarmupPreparationService } from '@api/endpoints/admin/warmup-accounts/warmup-preparation.service';
import { WarmupPreviewsService } from '@api/endpoints/admin/warmup-accounts/warmup-previews.service';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  resolvePageWindow,
  SearchPaginationQueryDto,
} from '@api/helpers/dto/pagination-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  ContentPreviewSerializer,
  WarmupAccountSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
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
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Admin / Warm-up Accounts')
@Controller('admin/warmup-accounts')
// Super-admin only. No IP allowlist: the console drives these routes from the
// operator's browser, whose IP changes, and SuperAdminGuard is the gate.
@UseGuards(SuperAdminGuard)
export class WarmupAccountsController {
  constructor(
    private readonly warmupAccountsService: AdminWarmupAccountsService,
    private readonly loggerService: LoggerService,
    private readonly preparationService: WarmupPreparationService,
    private readonly previewsService: WarmupPreviewsService,
  ) {}

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Provision a lead warm-up account' })
  async create(
    @Body() dto: CreateWarmupAccountDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    try {
      const account = await this.runAsPlatformAdmin(() =>
        this.warmupAccountsService.create(this.getActorUserId(user), dto),
      );
      return serializeSingle(request, WarmupAccountSerializer, account);
    } catch (error) {
      return ErrorResponse.handle(error, this.loggerService, 'createWarmup');
    }
  }

  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'List warm-up accounts' })
  async list(
    @Query() query: SearchPaginationQueryDto,
    @Req() request: Request,
  ) {
    try {
      const accounts = await this.runAsPlatformAdmin(async () => {
        const page = await this.warmupAccountsService.list({
          ...resolvePageWindow(query),
          search: query.search,
        });
        return {
          ...page,
          docs: await this.previewsService.listWithPreviews(page.docs),
        };
      });
      return serializeCollection(request, WarmupAccountSerializer, accounts);
    } catch (error) {
      return ErrorResponse.handle(error, this.loggerService, 'listWarmups');
    }
  }

  @Get(':id/invitation')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    summary: 'Inspect a warm-up invitation lifecycle and diagnostics',
  })
  async inspectInvitation(@Param('id') id: string, @Req() request: Request) {
    try {
      const account = await this.runAsPlatformAdmin(async () =>
        this.previewsService.withPreviews(
          await this.warmupAccountsService.inspectInvitation(id),
        ),
      );
      return serializeSingle(request, WarmupAccountSerializer, account);
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'inspectWarmupInvitation',
      );
    }
  }

  @Post(':id/invitation/send')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a pending warm-up invitation' })
  async sendInvitation(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    try {
      const account = await this.runAsPlatformAdmin(() =>
        this.warmupAccountsService.sendInvitation(
          id,
          this.getActorUserId(user),
        ),
      );
      return serializeSingle(request, WarmupAccountSerializer, account);
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'sendWarmupInvitation',
      );
    }
  }

  @Post(':id/invitation/resend')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend a warm-up invitation' })
  async resendInvitation(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    try {
      const account = await this.runAsPlatformAdmin(() =>
        this.warmupAccountsService.resendInvitation(
          id,
          this.getActorUserId(user),
        ),
      );
      return serializeSingle(request, WarmupAccountSerializer, account);
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'resendWarmupInvitation',
      );
    }
  }

  @Post(':id/invitation/revoke')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a warm-up invitation' })
  async revokeInvitation(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    try {
      const account = await this.runAsPlatformAdmin(() =>
        this.warmupAccountsService.revokeInvitation(
          id,
          this.getActorUserId(user),
        ),
      );
      return serializeSingle(request, WarmupAccountSerializer, account);
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'revokeWarmupInvitation',
      );
    }
  }

  @Post(':id/prepare')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Repair, fund, prepare or archive a warm-up workspace',
  })
  async prepare(
    @Param('id') id: string,
    @Body() dto: PrepareWarmupAccountDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    try {
      const account = await this.runAsPlatformAdmin(() =>
        this.preparationService.prepare(id, this.getActorUserId(user), dto),
      );
      return serializeSingle(request, WarmupAccountSerializer, account);
    } catch (error) {
      return ErrorResponse.handle(error, this.loggerService, 'prepareWarmup');
    }
  }

  @Post(':id/previews')
  @UseGuards(RolesGuard)
  @RolesDecorator('superadmin')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Mint a private link to the prepared profile' })
  async mintPreview(
    @Param('id') id: string,
    @Body() dto: MintContentPreviewDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    try {
      const preview = await this.runAsPlatformAdmin(() =>
        this.previewsService.mint(id, this.getActorUserId(user), dto),
      );
      return serializeSingle(request, ContentPreviewSerializer, preview);
    } catch (error) {
      return ErrorResponse.handle(error, this.loggerService, 'mintPreview');
    }
  }

  @Post(':id/previews/:previewId/revoke')
  @UseGuards(RolesGuard)
  @RolesDecorator('superadmin')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a private link; it returns 404 at once' })
  async revokePreview(
    @Param('id') id: string,
    @Param('previewId') previewId: string,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    try {
      const preview = await this.runAsPlatformAdmin(() =>
        this.previewsService.revoke(id, previewId, this.getActorUserId(user)),
      );
      return serializeSingle(request, ContentPreviewSerializer, preview);
    } catch (error) {
      return ErrorResponse.handle(error, this.loggerService, 'revokePreview');
    }
  }

  @Post(':id/previews/:previewId/extend')
  @UseGuards(RolesGuard)
  @RolesDecorator('superadmin')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Extend a private link' })
  async extendPreview(
    @Param('id') id: string,
    @Param('previewId') previewId: string,
    @Body() dto: ExtendContentPreviewDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    try {
      const preview = await this.runAsPlatformAdmin(() =>
        this.previewsService.extend(
          id,
          previewId,
          this.getActorUserId(user),
          dto,
        ),
      );
      return serializeSingle(request, ContentPreviewSerializer, preview);
    } catch (error) {
      return ErrorResponse.handle(error, this.loggerService, 'extendPreview');
    }
  }

  @Get(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Get warm-up account details' })
  async get(@Param('id') id: string, @Req() request: Request) {
    try {
      const account = await this.runAsPlatformAdmin(async () =>
        this.previewsService.withPreviews(
          await this.warmupAccountsService.get(id),
        ),
      );
      return serializeSingle(request, WarmupAccountSerializer, account);
    } catch (error) {
      return ErrorResponse.handle(error, this.loggerService, 'getWarmup');
    }
  }

  /**
   * Warm-up provisioning and preparation create and repair workspaces in the
   * TARGET customer organization (brand, member, wallet, invitation), never in
   * the operator's own tenant. The class-level SuperAdminGuard
   * already authorized the caller, so the work runs outside
   * request tenant enforcement.
   */
  private runAsPlatformAdmin<T>(work: () => Promise<T>): Promise<T> {
    return crossOrgUnsafe(async () => await work());
  }

  private getActorUserId(user: User): string {
    const actorUserId = (user.userId ?? user.id)?.toString().trim();

    if (!actorUserId) {
      throw new BadRequestException(
        'Local user id is required for warm-up account actions',
      );
    }

    return actorUserId;
  }
}
