import { SocialInboxService } from '@api/collections/social-inbox/services/social-inbox.service';
import type { XCommentBackfillResult } from '@api/collections/social-inbox/services/social-inbox-x-native-ingestion.service';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';

const identifier = z.string().trim().min(1).max(200);
const bodySchema = z.discriminatedUnion('isDryRun', [
  z.object({ isDryRun: z.literal(true) }).strict(),
  z
    .object({
      isDryRun: z.literal(false),
      maxUsd: z.number().min(0.15).max(50),
    })
    .strict(),
]);

/**
 * Reads up to thirty days of comments on the posts an account made on X itself.
 * X charges Genfeed for every one, so nothing else starts this, a request
 * without a body only estimates, and a real run names the most it may cost.
 */
@Controller(
  'admin/organizations/:organizationId/x-accounts/:credentialId/comment-backfill',
)
@UseGuards(IpWhitelistGuard, SuperAdminGuard, RolesGuard)
export class AdminXCommentBackfillController {
  constructor(private readonly inbox: SocialInboxService) {}

  @Post()
  @HttpCode(200)
  @RolesDecorator('superadmin')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  async run(
    @Param('organizationId') organizationId: string,
    @Param('credentialId') credentialId: string,
    @Body() body: unknown, // body-validation-audit: ignore - parsed with a zod schema in this handler
  ): Promise<XCommentBackfillResult> {
    for (const id of [organizationId, credentialId])
      if (!identifier.safeParse(id).success)
        throw new BadRequestException('Invalid identifier');
    const isEmpty =
      body === undefined ||
      (typeof body === 'object' &&
        body !== null &&
        Object.keys(body).length === 0);
    const parsed = bodySchema.safeParse(isEmpty ? { isDryRun: true } : body);
    if (!parsed.success)
      throw new BadRequestException(
        'Send isDryRun: true, or isDryRun: false with maxUsd between 0.15 and 50',
      );
    const options = parsed.data.isDryRun
      ? { isDryRun: true, maxUsd: 0 }
      : { isDryRun: false, maxUsd: parsed.data.maxUsd };
    return runWithTenantContext({ organizationId }, () =>
      this.inbox.backfillNativeXComments(organizationId, credentialId, options),
    );
  }
}
