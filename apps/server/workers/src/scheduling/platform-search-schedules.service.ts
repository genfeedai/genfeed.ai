import {
  type CredentialDocument,
  SERVER_TOKENS,
  type ServerCredentialStore,
} from '@api/index';
import { OrganicSearchService } from '@api/services/integrations/google-search-console/services/organic-search.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Inject, Injectable } from '@nestjs/common';

@Injectable()
export class PlatformSearchSchedulesService {
  constructor(
    private readonly logger: LoggerService,
    @Inject(SERVER_TOKENS.credentials)
    private readonly credentialsService: ServerCredentialStore,
    private readonly organicSearch: OrganicSearchService,
  ) {}
  async syncOrganicSearch() {
    const result = await this.credentialsService.findAll(
      {
        where: {
          platform: CredentialPlatform.GOOGLE_SEARCH_CONSOLE,
          isDeleted: false,
          isConnected: true,
        },
      },
      { pagination: false },
    );
    let completed = 0,
      failed = 0;
    for (const credential of result.docs as CredentialDocument[]) {
      const { userId, brandId, organizationId, externalId } = credential;
      if (!userId || !brandId || !organizationId || !externalId) continue;
      try {
        await this.organicSearch.review({
          organizationId,
          brandId,
          userId,
          siteUrl: externalId,
        });
        completed++;
      } catch {
        failed++;
        this.logger.warn('Search Console sync failed', {
          credentialId: credential.id,
        });
      }
    }
    return { completed, failed };
  }
}
