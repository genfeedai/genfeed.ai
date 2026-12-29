import { LocalhostOnlyGuard } from '@api/endpoints/system/guards/localhost-only.guard';
import { ReleasesService } from '@api/endpoints/system/releases.service';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { ConfigService } from '@libs/config/config.service';
import { Public } from '@libs/decorators/public.decorator';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

@ApiTags('System')
@Controller('system')
export class SystemController {
  constructor(
    private readonly configService: ConfigService,
    private readonly releasesService: ReleasesService,
  ) {}

  @WithoutBrandLimit('no-record')
  @Get('latest-release')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'Check the latest stable Genfeed release' })
  getLatestRelease() {
    return this.releasesService.latest();
  }

  @Public()
  @Get('db-mode')
  @UseGuards(LocalhostOnlyGuard)
  @ApiOperation({
    summary: 'Get the current database mode for local development',
  })
  getDbMode() {
    const mode = this.configService.get('DB_MODE') ?? 'development';

    return { mode };
  }
}
