import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import {
  RegisterPushDeviceDto,
  UnregisterPushDeviceDto,
} from '@api/services/notifications/push-devices/dto/push-device.dto';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import { NotificationDeviceSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@WithoutBrandLimit('own-account')
@AnyMemberWrite()
@Controller('notifications')
@UseGuards(RolesGuard)
export class PushDevicesController {
  constructor(private readonly pushDevicesService: PushDevicesService) {}

  @Post('register')
  @HttpCode(HttpStatus.OK)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async register(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegisterPushDeviceDto,
  ) {
    const device = await this.pushDevicesService.register(
      user.organizationId,
      user.userId ?? user.id,
      dto,
    );
    return serializeSingle(request, NotificationDeviceSerializer, device);
  }

  @Post('unregister')
  @HttpCode(HttpStatus.OK)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async unregister(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UnregisterPushDeviceDto,
  ) {
    return this.pushDevicesService.unregister(
      user.organizationId,
      user.userId ?? user.id,
      dto,
    );
  }
}
