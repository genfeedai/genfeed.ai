import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import { SignOutDeviceDto } from '@api/auth/dto/auth-device.dto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AuthDevicesService } from '@api/auth/services/auth-devices.service';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

/** Accepts a person's own session, never an API key. */
@AnyMemberWrite()
@ApiTags('Auth')
@ApiBearerAuth()
@Controller('auth/devices')
@UseGuards(BetterAuthGuard)
export class AuthDevicesController {
  constructor(private readonly authDevicesService: AuthDevicesService) {}

  @WithoutBrandLimit('own-account')
  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 60, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'List where the signed-in person is signed in' })
  list(@CurrentUser() user: User) {
    return this.authDevicesService.list(user);
  }

  @WithoutBrandLimit('own-account')
  @Post('sign-out')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Sign one other device out' })
  signOut(@CurrentUser() user: User, @Body() dto: SignOutDeviceDto) {
    return this.authDevicesService.signOut(user, dto);
  }

  @WithoutBrandLimit('own-account')
  @Post('sign-out-others')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Sign every device out except this one' })
  signOutOthers(@CurrentUser() user: User) {
    return this.authDevicesService.signOutOthers(user);
  }
}
