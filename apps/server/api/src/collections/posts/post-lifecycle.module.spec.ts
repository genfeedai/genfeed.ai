import { PostLifecycleModule } from '@api/collections/posts/post-lifecycle.module';
import { SERVER_TOKENS } from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { expect, it } from 'vitest';

it('wires post lifecycle refusals to the same activity outbox as publish failures', () => {
  expect(Reflect.getMetadata('imports', PostLifecycleModule)).toContain(
    ActivityRecordingModule,
  );
  expect(Reflect.getMetadata('providers', PostLifecycleModule)).toContainEqual({
    provide: SERVER_TOKENS.activityRecorder,
    useExisting: ActivityRecorderService,
  });
});
