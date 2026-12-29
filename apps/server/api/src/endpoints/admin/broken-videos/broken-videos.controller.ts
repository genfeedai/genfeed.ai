import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { McpOperatorAccess } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { BrokenVideoPurgeService } from '@api/services/video-retention/broken-video-purge.service';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';

const MAX_LIMIT = 500;

const identifier = z.string().trim().min(1).max(200);
const purgeSchema = z
  .object({
    afterId: identifier.optional(),
    dryRun: z.boolean().default(true),
    failedOlderThanHours: z.number().int().min(1).max(8760).default(24),
    limit: z.number().int().min(1).max(MAX_LIMIT).default(100),
  })
  .strict();

/**
 * Operator purge of clearly broken, never-posted videos in one organization
 * (a FAILED generation, or a video whose stored file is missing). Dry run by
 * default: it lists what it would remove and changes nothing until called
 * with `dryRun: false`.
 */
@Controller('admin/organizations/:organizationId/broken-videos')
@UseGuards(AdminAccessGuard)
@WithoutBrandLimit('platform-operator')
export class AdminBrokenVideosController {
  constructor(private readonly purgeService: BrokenVideoPurgeService) {}

  // AdminAccessGuard already limits this route to platform superadmins and
  // operator sessions; there is no member role to declare.
  @SkipRoles()
  @McpOperatorAccess()
  @Post('purge')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  async purge(
    @Param('organizationId') organizationId: string,
    @Body() body: unknown, // body-validation-audit: ignore - parsed with a zod schema in this handler
  ) {
    if (!identifier.safeParse(organizationId).success) {
      throw new BadRequestException('Invalid identifier');
    }
    const parsed = purgeSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        `dryRun must be a boolean, limit 1 to ${MAX_LIMIT}, failedOlderThanHours 1 to 8760`,
      );
    }

    return runWithTenantContext({ organizationId }, () =>
      this.purgeService.purge(organizationId, parsed.data),
    );
  }
}
