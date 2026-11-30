import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { IRepoSyncReview } from '@genfeedai/contracts/interfaces/admin/repo-sync.interface';
import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SyncWorkflowsDto } from './dto/sync-workflows.dto';
import { AdminWorkflowSyncService } from './workflow-sync.service';

/**
 * Brings the default workflows up to the public catalog repository without a
 * deploy. Defaults to a dry run that reports what a live run would change.
 */
@ApiTags('Admin / Sync')
@Controller('admin/sync/workflows')
@UseGuards(IpWhitelistGuard, SuperAdminGuard)
export class AdminWorkflowSyncController {
  constructor(private readonly sync: AdminWorkflowSyncService) {}

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(200)
  @RateLimit({ limit: 5, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Refresh the default workflows from genfeedai/catalog',
  })
  refresh(@Body() dto: SyncWorkflowsDto): Promise<IRepoSyncReview> {
    return this.sync.syncCatalogWorkflows(dto);
  }
}
