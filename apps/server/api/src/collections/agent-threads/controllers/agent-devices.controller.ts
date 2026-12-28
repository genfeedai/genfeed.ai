import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  AgentDeviceCheckInDto,
  OpenAgentRemoteControlDto,
} from '@api/collections/agent-threads/dto/agent-device.dto';
import type { AgentMember } from '@api/collections/agent-threads/interfaces/agent-device.interface';
import { AgentDevicesService } from '@api/collections/agent-threads/services/agent-devices.service';
import { resolveAgentThreadReadOrganizationId } from '@api/collections/agent-threads/utils/agent-thread-actor.util';
import {
  resolveAgentThreadDatabaseUserId,
  resolveAgentThreadOrganizationId,
} from '@api/collections/agent-threads/utils/agent-thread-identity.util';
import { UsersService } from '@api/collections/users/services/users.service';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { LocalTurnBudget } from '@api/helpers/guards/api-key/local-turn-budget.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { MemberRole } from '@genfeedai/contracts';
import type {
  IAgentDevice,
  IAgentDeviceCheckIn,
  IAgentRemoteControlSession,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

const WRITE_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.CREATOR,
  MemberRole.USER,
] as const;

/** The signed-in member's own computers, and nobody else's (#14336). */
@WithoutBrandLimit('own-account')
@ApiTags('Agent Computers')
@FeatureFlag('agent')
@Controller('agent/devices')
@UseGuards(RolesGuard)
@RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
export class AgentDevicesController {
  constructor(
    private readonly devices: AgentDevicesService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List your computers' })
  async list(
    @Req() req: Request,
    @CurrentUser() user: User,
  ): Promise<{ data: IAgentDevice[] }> {
    try {
      return { data: await this.devices.list(await this.member(user, req)) };
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'listDevices');
    }
  }

  @Post('remote-control-sessions')
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @RolesDecorator(...WRITE_ROLES)
  @ApiOperation({ summary: 'Let your other clients send to this computer' })
  async openRemoteControl(
    @Body() body: OpenAgentRemoteControlDto,
    @CurrentUser() user: User,
  ): Promise<IAgentRemoteControlSession> {
    try {
      return await this.devices.openRemoteControl(
        await this.member(user),
        body,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'openRemoteControl',
      );
    }
  }

  @Post('check-ins')
  @HttpCode(200)
  @LocalTurnBudget()
  @RateLimit({ limit: 120, scope: 'user', windowMs: 60_000 })
  @RolesDecorator(...WRITE_ROLES)
  @ApiOperation({ summary: 'Collect the messages waiting for this computer' })
  async checkIn(
    @Body() body: AgentDeviceCheckInDto,
    @CurrentUser() user: User,
  ): Promise<IAgentDeviceCheckIn> {
    try {
      return await this.devices.checkIn(
        await this.member(user),
        body.credential,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'checkInDevice');
    }
  }

  @Delete(':deviceId/remote-control')
  @HttpCode(204)
  @RolesDecorator(...WRITE_ROLES)
  @ApiOperation({ summary: 'Stop your other clients from sending to it' })
  async turnOffRemoteControl(
    @Param('deviceId') deviceId: string,
    @CurrentUser() user: User,
  ): Promise<void> {
    try {
      await this.devices.turnOffRemoteControl(
        await this.member(user),
        deviceId,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'turnOffRemoteControl',
      );
    }
  }

  @Delete(':deviceId')
  @HttpCode(204)
  @RolesDecorator(...WRITE_ROLES)
  @ApiOperation({ summary: 'Remove one of your computers' })
  async remove(
    @Param('deviceId') deviceId: string,
    @CurrentUser() user: User,
  ): Promise<void> {
    try {
      await this.devices.remove(await this.member(user), deviceId);
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'removeDevice');
    }
  }

  /** Reads pass their request: a superadmin may name another organization. */
  private async member(user: User, read?: Request): Promise<AgentMember> {
    return {
      apiKeyId: user.isApiKey ? user.apiKeyId : undefined,
      organizationId: read
        ? resolveAgentThreadReadOrganizationId(read, user)
        : resolveAgentThreadOrganizationId(user),
      userId: await resolveAgentThreadDatabaseUserId(user, this.usersService),
    };
  }
}
