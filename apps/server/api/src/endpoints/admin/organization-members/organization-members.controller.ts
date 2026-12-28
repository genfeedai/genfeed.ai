import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { McpOperatorAccess } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import {
  type AdminAddMemberResult,
  AdminOrganizationMembersService,
} from '@api/endpoints/admin/organization-members/organization-members.service';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';

const identifier = z.string().trim().min(1).max(200);

const addMemberSchema = z
  .object({
    brandIds: z.array(identifier).max(100).optional(),
    email: z.string().trim().email().max(320),
    firstName: z.string().trim().min(1).max(120).optional(),
    lastName: z.string().trim().min(1).max(120).optional(),
    roleKey: z.enum(['admin', 'member']).default('admin'),
  })
  .strict();

/**
 * Member-scoped routes resolve the organization from the caller's own
 * memberships, so a platform admin cannot reach a customer organization
 * through them. This route takes the organization explicitly and, unlike the
 * invitation flow, sends no email.
 */
@Controller('admin/organizations/:organizationId/members')
@UseGuards(AdminAccessGuard)
@WithoutBrandLimit('platform-operator')
export class AdminOrganizationMembersController {
  constructor(private readonly members: AdminOrganizationMembersService) {}

  @McpOperatorAccess()
  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  async list(@Param('organizationId') organizationId: string) {
    if (!identifier.safeParse(organizationId).success) {
      throw new BadRequestException('Invalid identifier');
    }
    return runWithTenantContext({ organizationId }, async () => ({
      data: await this.members.listMembers(organizationId),
    }));
  }

  @McpOperatorAccess()
  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  async add(
    @Param('organizationId') organizationId: string,
    @Body() body: unknown, // body-validation-audit: ignore - parsed with a zod schema in this handler
  ): Promise<{ data: AdminAddMemberResult }> {
    if (!identifier.safeParse(organizationId).success) {
      throw new BadRequestException('Invalid identifier');
    }
    const parsed = addMemberSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'A valid email, a role of admin or member and brandIds as a list are required',
      );
    }

    // The caller's own tenant is the operator organization, so the
    // organization-scoped Member queries need the path organization as the
    // tenant, as the other admin organization routes do.
    return runWithTenantContext({ organizationId }, async () => ({
      data: await this.members.addMember(organizationId, parsed.data),
    }));
  }
}
