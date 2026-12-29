import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { NotificationTopicChannelParamsDto } from '@api/collections/users/dto/notification-topic-channel-params.dto';
import { UpdateWorkflowEmailNotificationPreferenceDto } from '@api/collections/users/dto/update-workflow-email-notification-preference.dto';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { NotificationPreferenceService } from '@api/services/notifications/workflow-notifications/notification-preference.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import { NotificationPreferenceSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@WithoutBrandLimit('own-account')
@Controller('users/me/notification-preferences/topics')
@UseGuards(RolesGuard)
export class UsersNotificationPreferencesController {
  constructor(
    private readonly notificationPreferenceService: NotificationPreferenceService,
  ) {}

  @Get()
  @ApiKeyReadAccess()
  async findTopicChannelPreferences(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const docs =
      await this.notificationPreferenceService.findTopicChannelMatrixForUser(
        user.userId ?? user.id,
      );
    return serializeCollection(request, NotificationPreferenceSerializer, {
      docs,
    });
  }

  @Get(':topic/:channel')
  @ApiKeyReadAccess()
  async findTopicChannelPreference(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: NotificationTopicChannelParamsDto,
  ) {
    const data = await this.notificationPreferenceService.findForUser(
      user.userId ?? user.id,
      params.topic,
      params.channel,
    );
    return serializeSingle(request, NotificationPreferenceSerializer, data);
  }

  @AnyMemberWrite()
  @Patch(':topic/:channel')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async updateTopicChannelPreference(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: NotificationTopicChannelParamsDto,
    @Body() dto: UpdateWorkflowEmailNotificationPreferenceDto,
  ) {
    const data = await this.notificationPreferenceService.setForUser(
      user.userId ?? user.id,
      dto.isEnabled,
      params.topic,
      params.channel,
    );
    return serializeSingle(request, NotificationPreferenceSerializer, data);
  }
}
