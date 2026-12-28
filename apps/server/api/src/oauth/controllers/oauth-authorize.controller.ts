import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { OAuthExceptionFilter } from '@api/oauth/filters/oauth-exception.filter';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { Public } from '@libs/decorators/public.decorator';
import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Redirect,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OAuthAuthorizeDecisionDto } from '../dto/authorize-decision.dto';
import { OAuthAuthorizeRequestDto } from '../dto/authorize-request.dto';
import { OAuthAuthorizeService } from '../services/oauth-authorize.service';

@ApiTags('OAuth')
@Controller('oauth')
@UseFilters(OAuthExceptionFilter)
export class OAuthAuthorizeController {
  constructor(private readonly authorizeService: OAuthAuthorizeService) {}

  @Get('authorize')
  @Public()
  @Redirect()
  @RateLimit({ limit: 30, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({ summary: 'Begin an OAuth authorization-code flow' })
  async authorize(@Query() dto: OAuthAuthorizeRequestDto) {
    return {
      statusCode: 302,
      url: await this.authorizeService.buildAuthorizeRedirect(dto),
    };
  }

  @WithoutBrandLimit('own-account')
  @AnyMemberWrite()
  @Post('authorize/decision')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @UseGuards(BetterAuthGuard)
  @RateLimit({ limit: 8, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({ summary: 'Approve or deny OAuth access' })
  decide(@CurrentUser() user: User, @Body() dto: OAuthAuthorizeDecisionDto) {
    return this.authorizeService.decideAuthorization(user, dto);
  }
}
