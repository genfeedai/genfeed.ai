import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ClaimReferralDto } from '@api/collections/referrals/dto/claim-referral.dto';
import { CreateReferralCodeDto } from '@api/collections/referrals/dto/create-referral-code.dto';
import { UpdateReferralCodeDto } from '@api/collections/referrals/dto/update-referral-code.dto';
import {
  REFERRAL_ADMIN_MAX_PAGE,
  ReferralsService,
} from '@api/collections/referrals/services/referrals.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import {
  AnyMemberWrite,
  RolesDecorator,
} from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope, ReferralRewardStatus } from '@genfeedai/contracts';
import {
  ReferralAdminRewardSerializer,
  ReferralProgramSerializer,
  ReferralRewardSerializer,
} from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

const ADMIN_DEFAULT_LIMIT = 50;
const ADMIN_MAX_LIMIT = 100;

function parsePaginationValue(
  rawValue: string | undefined,
  fallback: number,
  maximum: number,
): number {
  if (!rawValue) {
    return fallback;
  }
  const parsed = Number(rawValue);
  if (!Number.isSafeInteger(parsed)) {
    return fallback;
  }
  return Math.min(Math.max(parsed, 1), maximum);
}

@AnyMemberWrite()
@AutoSwagger()
@ApiTags('Referrals')
@Controller('referrals')
@UseGuards(RolesGuard)
export class ReferralsController {
  constructor(private readonly referralsService: ReferralsService) {}

  @WithoutBrandLimit('own-account')
  @Get('me')
  @ApiKeyReadAccess()
  @RateLimit({ limit: 60, scope: 'user', windowMs: 60_000 })
  async getMine(@Req() request: RequestWithContext, @CurrentUser() user: User) {
    const program = await this.referralsService.getMine(
      this.actor(request, user),
    );
    return serializeSingle(request, ReferralProgramSerializer, program);
  }

  @WithoutBrandLimit('own-account')
  @Get('me/rewards')
  @ApiKeyReadAccess()
  @RateLimit({ limit: 60, scope: 'user', windowMs: 60_000 })
  async listMine(
    @Req() request: RequestWithContext,
    @CurrentUser() user: User,
  ) {
    const docs = await this.referralsService.listMyRewards(
      this.actor(request, user),
    );
    return serializeCollection(request, ReferralRewardSerializer, { docs });
  }

  @Post('me/codes')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 20, scope: 'user', windowMs: 60_000 })
  async createCode(
    @Req() request: RequestWithContext,
    @CurrentUser() user: User,
    @Body() body: CreateReferralCodeDto,
  ) {
    return this.referralsService.createCode(this.actor(request, user), body);
  }

  @Patch('me/codes/:codeId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  async updateCode(
    @Req() request: RequestWithContext,
    @CurrentUser() user: User,
    @Param('codeId') codeId: string,
    @Body() body: UpdateReferralCodeDto,
  ) {
    return this.referralsService.setCodeActive(
      this.actor(request, user),
      codeId,
      body.isActive,
    );
  }

  @WithoutBrandLimit('own-account')
  @Post('me/claim')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  async claim(
    @Req() request: RequestWithContext,
    @CurrentUser() user: User,
    @Body() body: ClaimReferralDto,
  ) {
    return this.referralsService.claim(this.actor(request, user), body.code);
  }

  @Get('admin/rewards')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator('superadmin')
  @RateLimit({ limit: 60, scope: 'user', windowMs: 60_000 })
  async listAdmin(
    @Req() request: RequestWithContext,
    @Query('limit') rawLimit?: string,
    @Query('page') rawPage?: string,
    @Query('status') rawStatus?: ReferralRewardStatus,
    @Query('search') rawSearch?: string,
    @Query('sort') rawSort?: string,
  ) {
    const limit = parsePaginationValue(
      rawLimit,
      ADMIN_DEFAULT_LIMIT,
      ADMIN_MAX_LIMIT,
    );
    const page = parsePaginationValue(rawPage, 1, REFERRAL_ADMIN_MAX_PAGE);
    const status = Object.values(ReferralRewardStatus).includes(
      rawStatus as ReferralRewardStatus,
    )
      ? rawStatus
      : undefined;
    // A repeated `?search=` key can arrive as an array; only a string is a term.
    const search =
      typeof rawSearch === 'string' ? rawSearch.trim() || undefined : undefined;
    const result = await this.referralsService.listAdmin({
      limit,
      page,
      ...(search ? { search } : {}),
      ...(typeof rawSort === 'string' && rawSort ? { sort: rawSort } : {}),
      ...(status ? { status } : {}),
    });
    return serializeCollection(request, ReferralAdminRewardSerializer, {
      docs: result.docs,
      limit,
      page,
      totalDocs: result.total,
      totalPages: Math.ceil(result.total / Math.max(limit, 1)),
    });
  }

  private actor(request: RequestWithContext, user: User) {
    const organizationId =
      request.context?.organizationId ?? user.organizationId;
    const userId = user.userId ?? user.id;
    if (!organizationId || !userId) {
      throw new UnauthorizedException('Active organization required');
    }
    return { organizationId, userId };
  }
}
