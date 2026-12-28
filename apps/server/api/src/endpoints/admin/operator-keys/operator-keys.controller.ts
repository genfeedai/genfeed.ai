import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import type {
  MintedOperatorKey,
  OperatorKeySummary,
} from '@api/endpoints/admin/operator-keys/operator-keys.service';
import { AdminOperatorKeysService } from '@api/endpoints/admin/operator-keys/operator-keys.service';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';

const DEFAULT_EXPIRY_DAYS = 90;
const MAX_EXPIRY_DAYS = 365;
const MAX_ALLOWED_IPS = 20;

const identifier = z.string().trim().min(1).max(200);
const mintSchema = z
  .object({
    allowedIps: z
      .array(z.union([z.ipv4(), z.ipv6()]))
      .min(1)
      .max(MAX_ALLOWED_IPS)
      .optional(),
    expiresInDays: z
      .number()
      .int()
      .positive()
      .max(MAX_EXPIRY_DAYS)
      .default(DEFAULT_EXPIRY_DAYS),
    label: z.string().trim().min(1).max(100),
  })
  .strict();

/**
 * Manage operator keys for headless agents.
 *
 * These routes are deliberately not marked `@McpOperatorAccess()`: a key can
 * be minted, listed and revoked only from a signed-in platform superadmin
 * session on an allowlisted IP, never by an operator key or an operator MCP
 * session. A key cannot mint another key.
 */
@Controller('admin/operator-keys')
@UseGuards(IpWhitelistGuard, SuperAdminGuard)
export class AdminOperatorKeysController {
  constructor(private readonly keys: AdminOperatorKeysService) {}

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  async mint(
    @Req() request: Request,
    @Body() body: unknown, // body-validation-audit: ignore - parsed with a zod schema in this handler
  ): Promise<{ data: MintedOperatorKey }> {
    const parsed = mintSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        `A label is required; expiresInDays is at most ${MAX_EXPIRY_DAYS}; allowedIps takes up to ${MAX_ALLOWED_IPS} IP addresses`,
      );
    }
    const { organizationId, userId } = this.caller(request);
    return runWithTenantContext({ organizationId }, async () => ({
      data: await this.keys.mint({ ...parsed.data, organizationId, userId }),
    }));
  }

  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  async list(@Req() request: Request): Promise<{ data: OperatorKeySummary[] }> {
    const { organizationId, userId } = this.caller(request);
    return runWithTenantContext({ organizationId }, async () => ({
      data: await this.keys.list(userId, organizationId),
    }));
  }

  @Delete(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(204)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  async revoke(
    @Req() request: Request,
    @Param('id') id: string,
  ): Promise<void> {
    if (!identifier.safeParse(id).success) {
      throw new BadRequestException('Invalid identifier');
    }
    const { organizationId, userId } = this.caller(request);
    await runWithTenantContext({ organizationId }, () =>
      this.keys.revoke(id, userId, organizationId),
    );
  }

  private caller(request: Request): { organizationId: string; userId: string } {
    const userId = request.context?.userId;
    const organizationId = request.context?.organizationId;
    if (!userId || !organizationId) {
      throw new UnauthorizedException();
    }
    return { organizationId, userId };
  }
}
