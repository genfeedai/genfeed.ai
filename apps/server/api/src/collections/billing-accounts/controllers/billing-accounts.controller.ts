import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { GrantBillingRoleDto } from '@api/collections/billing-accounts/dto/grant-billing-role.dto';
import { LinkOrganizationDto } from '@api/collections/billing-accounts/dto/link-organization.dto';
import { BillingAccountMigrationService } from '@api/collections/billing-accounts/services/billing-account-migration.service';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RefuseBrandLimitedKeys } from '@api/helpers/decorators/scopes/refuse-brand-limited-keys.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { BillingAccountSerializer } from '@genfeedai/serializers';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
@AutoSwagger()
@Controller('billing-accounts')
@RefuseBrandLimitedKeys()
@UseGuards(RolesGuard)
export class BillingAccountsController {
  constructor(
    private readonly billingAccountsService: BillingAccountsService,
    private readonly migrationService: BillingAccountMigrationService,
  ) {}

  @WithoutBrandLimit('billing')
  @Get('current')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getCurrent(
    @CurrentUser() user: User,
    @Req() request: RequestWithContext,
  ) {
    const organizationId = this.organizationId(request, user);
    const snapshot = await this.billingAccountsService.getSnapshot(
      organizationId,
      user.userId ?? user.id,
    );
    return serializeSingle(request, BillingAccountSerializer, snapshot);
  }

  @WithoutBrandLimit('billing')
  @Post('current/organizations')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async linkOrganization(
    @CurrentUser() user: User,
    @Req() request: RequestWithContext,
    @Body() body: LinkOrganizationDto,
  ) {
    const organizationId = this.organizationId(request, user);
    const account =
      await this.billingAccountsService.resolveForOrganization(organizationId);
    await this.billingAccountsService.linkOrganization({
      actorUserId: user.userId ?? user.id,
      billingAccountId: account.id,
      organizationId: body.organizationId,
    });
    // The snapshot is for the just-linked TARGET organization, not the
    // caller's own session organization — linkOrganization above already
    // proved, via its own explicit tenant-context switch (#5296), that the
    // actor administers both the billing account and the target
    // organization, so reading the target's now-shared billing-account
    // snapshot under that same explicit cross-org step is safe here too.
    const snapshot = await runWithTenantContext(
      { organizationId: body.organizationId },
      () =>
        this.billingAccountsService.getSnapshot(
          body.organizationId,
          user.userId ?? user.id,
        ),
    );
    return serializeSingle(request, BillingAccountSerializer, snapshot);
  }

  @WithoutBrandLimit('billing')
  @Delete('current/organizations/:organizationId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async detachOrganization(
    @CurrentUser() user: User,
    @Req() request: RequestWithContext,
    @Param('organizationId') organizationId: string,
  ) {
    const currentOrganizationId = this.organizationId(request, user);
    const account = await this.billingAccountsService.resolveForOrganization(
      currentOrganizationId,
    );
    await this.billingAccountsService.detachOrganization({
      actorUserId: user.userId ?? user.id,
      billingAccountId: account.id,
      organizationId,
    });
    const snapshot = await this.billingAccountsService.getSnapshot(
      currentOrganizationId,
      user.userId ?? user.id,
    );
    return serializeSingle(request, BillingAccountSerializer, snapshot);
  }

  @WithoutBrandLimit('billing')
  @Post('current/members')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async grantRole(
    @CurrentUser() user: User,
    @Req() request: RequestWithContext,
    @Body() body: GrantBillingRoleDto,
  ) {
    const organizationId = this.organizationId(request, user);
    const account =
      await this.billingAccountsService.resolveForOrganization(organizationId);
    await this.billingAccountsService.grantRole({
      actorUserId: user.userId ?? user.id,
      billingAccountId: account.id,
      role: body.role,
      userId: body.userId,
    });
    const snapshot = await this.billingAccountsService.getSnapshot(
      organizationId,
      user.userId ?? user.id,
    );
    return serializeSingle(request, BillingAccountSerializer, snapshot);
  }

  @WithoutBrandLimit('billing')
  @Delete('current/members/:userId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async revokeRole(
    @CurrentUser() user: User,
    @Req() request: RequestWithContext,
    @Param('userId') userId: string,
  ) {
    const organizationId = this.organizationId(request, user);
    const account =
      await this.billingAccountsService.resolveForOrganization(organizationId);
    await this.billingAccountsService.revokeRole({
      actorUserId: user.userId ?? user.id,
      billingAccountId: account.id,
      userId,
    });
    const snapshot = await this.billingAccountsService.getSnapshot(
      organizationId,
      user.userId ?? user.id,
    );
    return serializeSingle(request, BillingAccountSerializer, snapshot);
  }

  @Post('migrate/dry-run')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator('superadmin')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async dryRunMigration() {
    return this.migrationService.dryRun();
  }

  @Post('migrate/apply')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator('superadmin')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async applyMigration() {
    return this.migrationService.applyUnambiguous();
  }

  private organizationId(request: RequestWithContext, user: User): string {
    return request.context?.organizationId ?? user.organizationId;
  }
}
