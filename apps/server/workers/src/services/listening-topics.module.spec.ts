import { ListeningTopicsModule } from '@api/collections/listening-topics/listening-topics.module';
import { ListeningTopicCollectionWorkflowService } from '@api/collections/listening-topics/services/listening-topic-collection-workflow.service';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { CronListeningTopicsModule } from '@workers/crons/listening-topics/cron.listening-topics.module';
import { CronListeningTopicsService } from '@workers/crons/listening-topics/cron.listening-topics.service';

describe('CronListeningTopicsModule', () => {
  it('can obtain the collection workflow dependency from its imported module', () => {
    const imports: unknown[] =
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, CronListeningTopicsModule) ??
      [];
    const exports: unknown[] =
      Reflect.getMetadata(MODULE_METADATA.EXPORTS, ListeningTopicsModule) ?? [];
    expect(imports).toContain(ListeningTopicsModule);
    expect(exports).toContain(ListeningTopicCollectionWorkflowService);
  });

  it('queues the daily sweep', async () => {
    const enqueueSweep = vi.fn().mockResolvedValue('job-1');

    await new CronListeningTopicsService({
      enqueueSweep,
    } as unknown as ListeningTopicCollectionWorkflowService).collectDueTopics();

    expect(enqueueSweep).toHaveBeenCalledOnce();
  });
});
