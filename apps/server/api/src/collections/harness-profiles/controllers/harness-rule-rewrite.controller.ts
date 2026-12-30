import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { DecideRuleRewriteDto } from '@api/collections/harness-profiles/dto/rule-rewrite.dto';
import { HarnessRuleRewriteService } from '@api/collections/harness-profiles/services/harness-rule-rewrite.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

/**
 * Everyone who may save a brand rule: the existing rules endpoints refuse only
 * the read-only analytics and support roles.
 */
const DECIDER_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.CREATOR,
  MemberRole.USER,
] as const;

/** The better brand rule suggested after repeated refusals, and its decision. */
@AutoSwagger()
@ApiTags('Harness Profiles')
@Controller('harness-profiles/rule-rewrite')
export class HarnessRuleRewriteController {
  constructor(private readonly ruleRewrites: HarnessRuleRewriteService) {}

  @TenantReadPolicy('selected')
  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOpen(@CurrentUser() user: User, @Query('brandId') brandId: string) {
    if (!brandId?.trim()) {
      throw new BadRequestException('brandId query parameter is required');
    }
    return {
      proposal: await this.ruleRewrites.findOpen(
        resolveTenantReadScope(user).organizationId,
        brandId,
      ),
    };
  }

  @Post('accept')
  @UseGuards(RolesGuard)
  @RolesDecorator(...DECIDER_ROLES)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  accept(@CurrentUser() user: User, @Body() dto: DecideRuleRewriteDto) {
    return this.ruleRewrites.accept({
      brandId: dto.brandId,
      organizationId: user.organizationId,
      proposalId: dto.proposalId,
      userId: user.userId ?? user.id,
    });
  }

  @Post('dismiss')
  @UseGuards(RolesGuard)
  @RolesDecorator(...DECIDER_ROLES)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async dismiss(@CurrentUser() user: User, @Body() dto: DecideRuleRewriteDto) {
    await this.ruleRewrites.dismiss({
      brandId: dto.brandId,
      organizationId: user.organizationId,
      proposalId: dto.proposalId,
      userId: user.userId ?? user.id,
    });
    return { dismissed: true };
  }
}
