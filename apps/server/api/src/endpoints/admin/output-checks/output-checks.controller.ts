import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { FileCheckService } from '@api/services/output-check/file-check.service';
import { ScriptCheckService } from '@api/services/output-check/script-check.service';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  OutputFileCheckReport,
  ScriptCheckReport,
} from '@genfeedai/contracts/interfaces';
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
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';

const identifier = z.string().trim().min(1).max(200);
const seconds = z.number().positive().max(3600);
const side = z.number().int().positive().max(20_000);
/** The amount the operator agrees to spend, in dollars. */
const acceptedCostUsd = z.number().positive().max(1).optional();

const scriptSchema = z
  .object({
    acceptedCostUsd,
    brandId: identifier,
    durationSeconds: seconds.optional(),
    instructions: z.string().trim().max(5000).optional(),
    platform: z.string().trim().min(1).max(50).optional(),
    script: z.string().trim().min(1).max(20_000),
    topic: z.string().trim().min(1).max(2000),
  })
  .strict();
const fileSchema = z
  .object({
    acceptedCostUsd,
    clipIds: z.array(identifier).min(1).max(50).optional(),
    ingredientId: identifier,
    requested: z
      .object({
        durationSeconds: seconds.optional(),
        height: side.optional(),
        width: side.optional(),
      })
      .strict()
      .optional(),
    script: z.string().trim().min(1).max(20_000).optional(),
  })
  .strict();

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new BadRequestException(
    parsed.error.issues
      .map(({ message, path }) => `${path.join('.') || 'body'}: ${message}`)
      .join('; '),
  );
}

/**
 * An operator checks one finished result. This is the only way to start these
 * checks: no generation, event or schedule does. Free parts run at once. A part
 * that costs money returns its price first and runs when the same request is
 * sent again with `acceptedCostUsd` at or above `paid.maximumCostUsd`.
 */
@ApiTags('Admin / Output checks')
@Controller('admin/organizations/:organizationId/output-checks')
@UseGuards(IpWhitelistGuard, SuperAdminGuard, RolesGuard)
export class OutputChecksController {
  constructor(
    private readonly scripts: ScriptCheckService,
    private readonly files: FileCheckService,
  ) {}

  @Post('script')
  @HttpCode(200)
  @RolesDecorator('superadmin')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Check one script against its request and the brand rules',
  })
  async checkScript(
    @Param('organizationId') organizationId: string,
    @CurrentUser() user: User,
    @Body() body: unknown, // body-validation-audit: ignore - parsed with a zod schema in this handler
  ): Promise<ScriptCheckReport> {
    const input = parse(scriptSchema, body);
    const organization = parse(identifier, organizationId);
    return runWithTenantContext({ organizationId: organization }, () =>
      this.scripts.check({
        ...input,
        organizationId: organization,
        userId: user.id,
      }),
    );
  }

  @Post('file')
  @HttpCode(200)
  @RolesDecorator('superadmin')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Check one finished image, voice, clip or joined video',
  })
  async checkFile(
    @Param('organizationId') organizationId: string,
    @Body() body: unknown, // body-validation-audit: ignore - parsed with a zod schema in this handler
  ): Promise<OutputFileCheckReport> {
    const input = parse(fileSchema, body);
    const organization = parse(identifier, organizationId);
    return runWithTenantContext({ organizationId: organization }, () =>
      this.files.check({ ...input, organizationId: organization }),
    );
  }
}
