import { AuthBootstrapService } from '@api/auth/services/auth-bootstrap.service';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { Controller, Get, Req } from '@nestjs/common';

@WithoutBrandLimit('own-account')
@Controller('auth')
export class AuthBootstrapController {
  constructor(private readonly authBootstrapService: AuthBootstrapService) {}

  @TenantReadPolicy('owner')
  @Get('bootstrap')
  @ApiKeyReadAccess()
  async bootstrap(
    @Req() req: Parameters<AuthBootstrapService['getBootstrap']>[0],
  ) {
    return await this.authBootstrapService.getBootstrap(req);
  }

  @TenantReadPolicy('owner')
  @Get('bootstrap/overview')
  @ApiKeyReadAccess()
  async overviewBootstrap(
    @Req() req: Parameters<AuthBootstrapService['getOverviewBootstrap']>[0],
  ) {
    return await this.authBootstrapService.getOverviewBootstrap(req);
  }
}
