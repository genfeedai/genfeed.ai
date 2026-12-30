import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import {
  CreateDesktopAuthCodeDto,
  DesktopAuthCodeStatusDto,
  ExchangeDesktopAuthCodeDto,
} from '@api/auth/dto/desktop-auth.dto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AuthDesktopService } from '@api/auth/services/auth-desktop.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { Public } from '@libs/decorators/public.decorator';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

@AnyMemberWrite()
@ApiTags('Auth')
@Controller('auth/desktop')
export class AuthDesktopController {
  constructor(private readonly authDesktopService: AuthDesktopService) {}

  @WithoutBrandLimit('own-account')
  @Post('sign-out')
  @RequiredScopes(ApiKeyScope.BRANDS_READ, ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Revoke the current Desktop key' })
  signOut(@CurrentUser() user: User) {
    return this.authDesktopService.signOut(user);
  }

  @WithoutBrandLimit('own-account')
  @Post('authorize')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @UseGuards(BetterAuthGuard)
  @RateLimit({ limit: 8, scope: 'ip', windowMs: 60000 })
  @ApiOperation({
    summary: 'Create a one-time desktop authorization code',
  })
  @ApiResponse({
    description: 'Desktop authorization code created',
    status: HttpStatus.CREATED,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async authorize(
    @CurrentUser() user: User,
    @Req() request: Request,
    @Body() dto: CreateDesktopAuthCodeDto,
  ) {
    return this.authDesktopService.createCode(user, request, dto);
  }

  @WithoutBrandLimit('own-account')
  @Post('status')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @UseGuards(BetterAuthGuard)
  @RateLimit({ limit: 90, scope: 'ip', windowMs: 60000 })
  @ApiOperation({
    summary:
      'Report whether the desktop app has exchanged an authorization code',
  })
  @ApiResponse({
    description: 'Desktop authorization code status',
    status: HttpStatus.CREATED,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: false })
  status(@CurrentUser() user: User, @Body() dto: DesktopAuthCodeStatusDto) {
    return this.authDesktopService.getCodeStatus(user, dto);
  }

  @Post('exchange')
  @Public()
  @RateLimit({ limit: 10, scope: 'ip', windowMs: 60000 })
  @ApiOperation({
    summary: 'Exchange a one-time desktop code for a desktop session',
  })
  @ApiResponse({
    description: 'Desktop session created',
    status: HttpStatus.CREATED,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  exchange(@Body() dto: ExchangeDesktopAuthCodeDto, @Req() request: Request) {
    const userAgent = request.headers['user-agent'];
    return this.authDesktopService.exchangeCode(
      dto,
      userAgent ? { ipAddress: request.ip, userAgent } : undefined,
    );
  }
}
