vi.mock('@workers/queues/queues.module', () => ({
  WorkersQueuesModule: class WorkersQueuesModule {},
}));

import { IMAGE_GENERATION_QUEUE } from '@genfeedai/contracts/queue';
import { getQueueToken } from '@nestjs/bullmq';
import { CronIngredientsModule } from '@workers/crons/ingredients/cron.ingredients.module';

describe('CronIngredientsModule', () => {
  it('should be defined', () => {
    expect(CronIngredientsModule).toBeDefined();
  });

  it('registers the image queue the timeout check reads', () => {
    const imports: { exports?: { name?: string }[] }[] =
      Reflect.getMetadata('imports', CronIngredientsModule) ?? [];
    const queues = imports.flatMap(({ exports = [] }) => exports);
    expect(queues).toContainEqual(
      expect.objectContaining({
        provide: getQueueToken(IMAGE_GENERATION_QUEUE),
      }),
    );
  });
});
