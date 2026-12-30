import { CampaignsModule } from '@api/collections/campaigns/campaigns.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import { PostsCoreModule } from '@api/collections/posts/posts-core.module';
import { SchedulesModule } from '@api/collections/schedules/schedules.module';
import { TurboRunModule } from '@api/services/turbo-run/turbo-run.module';
import { MODULE_METADATA } from '@nestjs/common/constants';

const read = (key: string, target: object): unknown[] =>
  Reflect.getMetadata(key, target) ?? [];

/**
 * PostsService takes the check as optional, so a module that lost it would
 * still start and book TikTok posts nobody checked.
 */
describe('the TikTok audience check reaches every module that books posts', () => {
  it('is offered by the credentials module', () => {
    expect(read(MODULE_METADATA.PROVIDERS, CredentialsCoreModule)).toContain(
      TikTokBookingAudienceService,
    );
    expect(read(MODULE_METADATA.EXPORTS, CredentialsCoreModule)).toContain(
      TikTokBookingAudienceService,
    );
  });

  it.each([
    ['campaigns', CampaignsModule],
    ['posts', PostsCoreModule],
    ['schedules', SchedulesModule],
    ['turbo runs', TurboRunModule],
  ])('is within reach of %s', (_name, module) => {
    expect(read(MODULE_METADATA.IMPORTS, module)).toContain(
      CredentialsCoreModule,
    );
  });
});
