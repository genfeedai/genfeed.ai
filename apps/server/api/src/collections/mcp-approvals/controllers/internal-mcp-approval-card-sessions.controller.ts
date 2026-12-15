import { CreateMcpApprovalCardSessionDto } from '@api/collections/mcp-approvals/dto/create-mcp-approval-card-session.dto';
import type { McpApprovalCardSession } from '@api/collections/mcp-approvals/interfaces/mcp-approval-card-session.interface';
import { McpApprovalCardSessionsService } from '@api/collections/mcp-approvals/services/mcp-approval-card-sessions.service';
import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { AdminApiKeyGuard } from '@api/helpers/guards/admin-api-key/admin-api-key.guard';
import { InternalCallers } from '@api/helpers/guards/admin-api-key/internal-callers.decorator';
import { Public } from '@libs/decorators/public.decorator';
import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

/**
 * Card sessions for approval cards answered over HTTPS (#13248). Only the MCP
 * server calls these; the key it gets never leaves it. The caller is a service,
 * not a member, so no member role applies: the service re-checks the session's
 * member, organization and approval instead.
 */
@Controller('internal/mcp-approvals')
@Public()
@UseGuards(AdminApiKeyGuard)
@InternalCallers('mcp')
export class InternalMcpApprovalCardSessionsController {
  constructor(private readonly cardSessions: McpApprovalCardSessionsService) {}

  @Post(':approvalId/card-sessions')
  @SkipRoles()
  create(
    @Param('approvalId') approvalId: string,
    @Body() dto: CreateMcpApprovalCardSessionDto,
  ): Promise<McpApprovalCardSession> {
    return this.cardSessions.mint({
      approvalId,
      parentApiKeyId: dto.apiKeyId,
    });
  }

  @Delete('card-sessions/:keyId')
  @SkipRoles()
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(@Param('keyId') keyId: string): Promise<void> {
    await this.cardSessions.revoke(keyId);
  }
}
