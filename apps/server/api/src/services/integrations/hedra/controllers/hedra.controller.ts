import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  describeProviderCatalogError,
  type ProviderCatalogResponse,
  serializeProviderCatalog,
  throwProviderCatalogError,
} from '@api/services/integrations/_shared/serialize-provider-catalog';
import { HedraService } from '@api/services/integrations/hedra/services/hedra.service';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Controller, Get, Param } from '@nestjs/common';

type HedraJobStatusResponse = ProviderCatalogResponse<
  'job-status',
  {
    jobId: string;
    [key: string]: unknown;
  }
>;

type HedraStatusResponse = ProviderCatalogResponse<
  'service-status',
  {
    provider: 'hedra';
    isConnected: boolean;
    hasCustomKey: boolean;
  }
>;

@AutoSwagger()
@Controller('hedra')
export class HedraController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly hedraService: HedraService,
  ) {}

  @Get('jobs/:jobId')
  @ApiKeyReadAccess()
  async getJobStatus(
    @Param('jobId') jobId: string,
    @CurrentUser() user: User,
  ): Promise<HedraJobStatusResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, { jobId });

    try {
      const status = await this.hedraService.getJobStatus(
        jobId,
        user.organizationId,
      );

      return serializeProviderCatalog({
        attributes: {
          jobId,
          ...status,
        },
        type: 'job-status',
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} failed`,
        undefined,
        describeProviderCatalogError(error),
      );
      throwProviderCatalogError('Failed to fetch job status', error);
    }
  }

  @Get('status')
  @ApiKeyReadAccess()
  async getStatus(@CurrentUser() user: User): Promise<HedraStatusResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url);

    try {
      // Try to fetch voices to check if API key is valid
      let isConnected = false;
      let hasCustomKey = false;

      await this.hedraService.getVoices(user.organizationId);
      isConnected = true;

      // Check if using custom key
      hasCustomKey = !!user.organizationId;

      return serializeProviderCatalog({
        attributes: {
          hasCustomKey,
          isConnected,
          provider: 'hedra',
        },
        type: 'service-status',
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} failed`,
        undefined,
        describeProviderCatalogError(error),
      );
      throwProviderCatalogError('Failed to check Hedra status', error);
    }
  }
}
