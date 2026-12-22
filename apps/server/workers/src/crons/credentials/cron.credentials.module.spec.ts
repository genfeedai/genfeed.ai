vi.mock('@workers/services/social-integrations.module', () => ({
  SocialIntegrationsModule: class SocialIntegrationsModule {},
}));

import { CredentialRefresherRegistry } from '@api/collections/credentials/services/credential-refresher.registry';
import { FanvueModule } from '@api/services/integrations/fanvue/fanvue.module';
import { SnapchatModule } from '@api/services/integrations/snapchat/snapchat.module';
import { CronCredentialsModule } from '@workers/crons/credentials/cron.credentials.module';

describe('CronCredentialsModule', () => {
  it('wires the shared refresher registry and every provider it resolves', () => {
    expect(Reflect.getMetadata('providers', CronCredentialsModule)).toContain(
      CredentialRefresherRegistry,
    );
    expect(Reflect.getMetadata('imports', CronCredentialsModule)).toEqual(
      expect.arrayContaining([SnapchatModule, FanvueModule]),
    );
  });
});
