import { CredentialSettingsController } from '@api/collections/credentials/controllers/credential-settings.controller';
import { CredentialsController } from '@api/collections/credentials/controllers/credentials.controller';
import { CredentialsPublishingController } from '@api/collections/credentials/controllers/credentials-publishing.controller';
import { CredentialsModule } from '@api/collections/credentials/credentials.module';
import { CredentialPublishingOperationsService } from '@api/collections/credentials/services/credential-publishing-operations.service';
import { CredentialRefresherRegistry } from '@api/collections/credentials/services/credential-refresher.registry';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('CredentialsModule', () => {
  it('should be defined', () => {
    expect(CredentialsModule).toBeDefined();
  });

  it('registers the publishing controller before wildcard credential routes', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, CredentialsModule),
    ).toEqual([
      CredentialsPublishingController,
      CredentialSettingsController,
      CredentialsController,
    ]);
  });

  it('registers the bounded publishing operations service', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, CredentialsModule),
    ).toEqual([
      CredentialPublishingOperationsService,
      CredentialRefresherRegistry,
      RolesGuard,
    ]);
  });
});
