import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { registerStoryActions } from '@api/collections/workflows/utils/story-actions';
import { ByokService } from '@api/services/byok/byok.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import type { WorkflowEngine } from '@genfeedai/workflows/engine';
import { ConfigService } from '@libs/config/config.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class WorkflowStoryExecutorRegistrarService {
  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly helper: WorkflowEngineExecutorHelperService,
    private readonly files: FilesClientService,
    private readonly queue: FileQueueService,
    private readonly byok: ByokService,
    private readonly fal: FalService,
    private readonly config: ConfigService,
  ) {}
  register(engine: WorkflowEngine) {
    registerStoryActions(engine, {
      generationKinds: this.generationKinds,
      helper: this.helper,
      files: this.files,
      queue: this.queue,
      base: this.config.ingredientsEndpoint,
      byok: this.byok,
      fal: this.fal,
    });
  }
}
