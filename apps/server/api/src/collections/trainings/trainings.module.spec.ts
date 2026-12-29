import { TrainingsModule } from '@api/collections/trainings/trainings.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';

describe('TrainingsModule', () => {
  it('reaches the files service directly, not through its job queue', () => {
    const imports = Reflect.getMetadata('imports', TrainingsModule);

    expect(imports).toContain(FilesClientModule);
    expect(imports).not.toContain(FileQueueModule);
  });
});
