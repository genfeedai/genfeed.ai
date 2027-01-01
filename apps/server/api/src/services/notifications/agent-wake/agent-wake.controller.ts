import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { AgentWakeDeliveryError } from '@api/services/notifications/agent-wake/agent-wake-delivery.error';
import { AgentWakeDeliveryService } from '@api/services/notifications/agent-wake/agent-wake-delivery.service';
import { AgentWakeTargetsService } from '@api/services/notifications/agent-wake/agent-wake-targets.service';
import { SaveAgentWakeTargetDto } from '@api/services/notifications/agent-wake/dto/save-agent-wake-target.dto';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { AgentWakeTargetSerializer } from '@genfeedai/serializers';
import {
  BadGatewayException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * A member's own agent. Keys need the admin scope, so an agent connected with
 * an ordinary key cannot point these wakes somewhere else.
 */
@WithoutBrandLimit('own-account')
@AnyMemberWrite()
@Controller('notifications/agent-wake')
@UseGuards(RolesGuard)
export class AgentWakeController {
  constructor(
    private readonly targets: AgentWakeTargetsService,
    private readonly delivery: AgentWakeDeliveryService,
  ) {}

  /** A list of none or one, so "not connected" is not an error. */
  @Get()
  @TenantReadPolicy('owner')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async find(@Req() request: Request, @CurrentUser() user: AuthenticatedUser) {
    const target = await this.targets.find(
      user.organizationId,
      user.userId ?? user.id,
    );
    return serializeCollection(request, AgentWakeTargetSerializer, {
      docs: target ? [target] : [],
    });
  }

  @Put()
  @RequiredScopes(ApiKeyScope.ADMIN)
  async save(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SaveAgentWakeTargetDto,
  ) {
    const target = await this.targets.save(
      user.organizationId,
      user.userId ?? user.id,
      dto,
    );
    return serializeSingle(request, AgentWakeTargetSerializer, target);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async remove(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    await this.targets.remove(user.organizationId, user.userId ?? user.id);
  }

  @Post('test')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 5, scope: 'user', windowMs: 60_000 })
  async test(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    try {
      const outcome = await this.delivery.test(
        user.organizationId,
        user.userId ?? user.id,
        randomUUID(),
      );
      if (outcome.status === 'skipped') {
        throw new NotFoundException('Connected agent');
      }
    } catch (error: unknown) {
      if (error instanceof AgentWakeDeliveryError) {
        throw new BadGatewayException(error.message);
      }
      throw error;
    }
  }
}
