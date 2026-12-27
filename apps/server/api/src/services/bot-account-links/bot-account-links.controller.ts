import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import {
  BotAccountLinkCodeDto,
  ClaimApprovedAccountDto,
  ConnectXAccountDto,
  StartBotAccountLinkDto,
} from '@api/services/bot-account-links/dto/bot-account-link.dto';
import type { BotAccountOwner } from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  IBotAccountLinkChallenge,
  IBotAccountLinkOverview,
  IBotAccountLinkStart,
} from '@genfeedai/contracts/interfaces';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

function ownerOf(user: User): BotAccountOwner {
  return {
    organizationId: user.organizationId,
    userId: user.userId ?? user.id,
  };
}

/**
 * A person's own chat connections. Signed-in sessions only: an API key must
 * never be able to hand its owner's account to a chat identity.
 */
@AnyMemberWrite()
@ApiTags('Bot Account Links')
@ApiBearerAuth()
@UseGuards(BetterAuthGuard)
@Controller('bot-account-links')
export class BotAccountLinksController {
  constructor(private readonly links: BotAccountLinksService) {}

  @WithoutBrandLimit('own-account')
  @Get()
  @TenantReadPolicy('owner')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    summary: 'List the chat accounts the person connected to this workspace',
  })
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  list(@CurrentUser() user: User): Promise<IBotAccountLinkOverview> {
    return this.links.list(ownerOf(user));
  }

  @WithoutBrandLimit('own-account')
  @Post('challenges')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 8, scope: 'ip', windowMs: 60000 })
  @ApiOperation({ summary: 'Create a one-time link to open in a chat app' })
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  start(
    @CurrentUser() user: User,
    @Body() dto: StartBotAccountLinkDto,
  ): Promise<IBotAccountLinkStart> {
    return this.links.startFromWeb(dto.platform, ownerOf(user));
  }

  @WithoutBrandLimit('own-account')
  @Post('challenges/status')
  @HttpCode(HttpStatus.OK)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 90, scope: 'ip', windowMs: 60000 })
  @ApiOperation({ summary: 'Report which chat account a one-time link is for' })
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  status(
    @CurrentUser() user: User,
    @Body() dto: BotAccountLinkCodeDto,
  ): Promise<IBotAccountLinkChallenge> {
    return this.links.readChallenge(dto.code, ownerOf(user));
  }

  @WithoutBrandLimit('own-account')
  @Post('confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 8, scope: 'ip', windowMs: 60000 })
  @ApiOperation({ summary: 'Connect the chat account a one-time link is for' })
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  confirm(
    @CurrentUser() user: User,
    @Body() dto: BotAccountLinkCodeDto,
  ): Promise<void> {
    return this.links.confirm(dto.code, ownerOf(user));
  }

  @WithoutBrandLimit('own-account')
  @Post('approvals')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 8, scope: 'ip', windowMs: 60000 })
  @ApiOperation({
    summary: 'Answer a one-time link with the chat account that approved it',
  })
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  claimApprovedAccount(
    @CurrentUser() user: User,
    @Body() dto: ClaimApprovedAccountDto,
  ): Promise<void> {
    return this.links.claimFromApproval(
      dto.code,
      dto.authorizationCode,
      ownerOf(user),
    );
  }

  @AssignedBrandsOnly('content')
  @Post('x-accounts')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 8, scope: 'ip', windowMs: 60000 })
  @ApiOperation({
    summary:
      'Let mentions from an X account the person signed in to act for them',
  })
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  connectXAccount(
    @CurrentUser() user: User,
    @Body() dto: ConnectXAccountDto,
  ): Promise<void> {
    return this.links.connectXAccount(dto.credentialId, ownerOf(user));
  }

  @WithoutBrandLimit('own-account')
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Disconnect a chat account' })
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  unlink(@CurrentUser() user: User, @Param('id') id: string): Promise<void> {
    return this.links.unlink(id, ownerOf(user));
  }
}
