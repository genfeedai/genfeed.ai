import { AccountHealthService } from '@api/collections/credentials/services/account-health.service';
import { AccountPublishingContextService } from '@api/collections/credentials/services/account-publishing-context.service';
import { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import { CredentialPostingTimesService } from '@api/collections/credentials/services/credential-posting-times.service';
import { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { ProviderAccountPurgeService } from '@api/collections/credentials/services/provider-account-purge.service';
import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import { PublishingProviderSetupModule } from '@api/collections/publishing-setup/publishing-provider-setup.module';
import { CommonModule } from '@api/common/common.module';
import { SERVER_TOKENS } from '@api/index';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { Module } from '@nestjs/common';

const SERVER_CREDENTIAL_STORE_PROVIDER = {
  provide: SERVER_TOKENS.credentials,
  useExisting: CredentialsService,
};

/**
 * This module is a leaf that most of the graph imports, so it must not reach
 * back up it. `CommonModule` and `PublishingProviderSetupModule` have no
 * imports of their own, so they are safe to pull in directly; `QuotaService`
 * is resolved through `ModuleRef` inside
 * `CredentialPublishingReadinessService` rather than imported here.
 */
@Module({
  exports: [
    AccountHealthService,
    AccountPublishingContextService,
    CredentialCryptoService,
    CredentialPostingTimesService,
    CredentialPublishingReadinessService,
    CredentialsService,
    PublishingProviderSetupModule,
    SERVER_CREDENTIAL_STORE_PROVIDER,
    TikTokBookingAudienceService,
  ],
  imports: [CommonModule, FilesClientModule, PublishingProviderSetupModule],
  providers: [
    AccountHealthService,
    AccountPublishingContextService,
    CredentialCryptoService,
    CredentialPostingTimesService,
    CredentialPublishingReadinessService,
    CredentialsService,
    ProviderAccountPurgeService,
    SERVER_CREDENTIAL_STORE_PROVIDER,
    TikTokBookingAudienceService,
  ],
})
export class CredentialsCoreModule {}
