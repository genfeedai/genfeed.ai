import { CreditsModule } from '@api/collections/credits/credits.module';
import { StreaksActivityListener } from '@api/collections/streaks/listeners/streaks-activity.listener';
import { StreaksModule } from '@api/collections/streaks/streaks.module';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('StreaksModule', () => {
  it('listens for activity and awards credits without importing the notification outbox', () => {
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, StreaksModule);
    expect(imports).toContain(CreditsModule);
    expect(imports).not.toContain(ActivityRecordingModule);
    expect(
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, StreaksModule),
    ).toContain(StreaksActivityListener);
  });
});
