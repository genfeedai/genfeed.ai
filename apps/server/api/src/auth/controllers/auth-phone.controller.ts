import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import {
  CollectPhoneSessionDto,
  ConfirmPhoneSignInDto,
  PhoneSignInRequestDto,
  ScanPhoneSignInDto,
} from '@api/auth/dto/phone-auth.dto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AuthPhoneService } from '@api/auth/services/auth-phone.service';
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
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/**
 * Codes and secrets travel in request bodies only, so they stay out of access
 * logs. The signed-in routes accept a person's session, never an API key.
 */
@AnyMemberWrite()
@ApiTags('Auth')
@Controller('auth/phone')
export class AuthPhoneController {
  constructor(private readonly authPhoneService: AuthPhoneService) {}

  @WithoutBrandLimit('own-account')
  @Post('codes')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @UseGuards(BetterAuthGuard)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Create a one-time code that signs a phone in' })
  create(@CurrentUser() user: User) {
    return this.authPhoneService.createCode(user);
  }

  @WithoutBrandLimit('own-account')
  @Post('codes/status')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @UseGuards(BetterAuthGuard)
  @HttpCode(HttpStatus.OK)
  @RateLimit({ limit: 90, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Report which phone scanned the code' })
  status(@CurrentUser() user: User, @Body() dto: PhoneSignInRequestDto) {
    return this.authPhoneService.getStatus(user, dto);
  }

  @WithoutBrandLimit('own-account')
  @Post('codes/confirm')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @UseGuards(BetterAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Let the phone that shows this number sign in' })
  confirm(@CurrentUser() user: User, @Body() dto: ConfirmPhoneSignInDto) {
    return this.authPhoneService.confirm(user, dto);
  }

  @WithoutBrandLimit('own-account')
  @Post('codes/cancel')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiBearerAuth()
  @UseGuards(BetterAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ limit: 20, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Withdraw a phone sign-in code' })
  cancel(@CurrentUser() user: User, @Body() dto: PhoneSignInRequestDto) {
    return this.authPhoneService.cancel(user, dto);
  }

  @Post('scan')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 10, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Use up a scanned code and get a number to confirm',
  })
  scan(@Body() dto: ScanPhoneSignInDto) {
    return this.authPhoneService.scan(dto);
  }

  @Post('session')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 120, scope: 'ip', windowMs: 60_000 })
  @ApiOperation({ summary: 'Collect the session once the computer confirmed' })
  session(@Body() dto: CollectPhoneSessionDto, @Req() request: Request) {
    return this.authPhoneService.collectSession(dto, request.ip);
  }
}
