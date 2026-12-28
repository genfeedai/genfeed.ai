import type { FalVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import { VideoGenerationProviderDispatchService } from '@api/collections/videos/services/video-generation-provider-dispatch.service';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowVideoDispatchService } from '@api/collections/workflows/services/workflow-video-dispatch.service';
import type { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { createMockLogger } from '@libs/logger/logger.mock';

type RunModel = (
  model: string,
  input: Record<string, unknown>,
  apiKey: string | undefined,
  continuationId: string,
) => Promise<string | undefined>;

const absent = <T>(): T => ({ supports: () => false }) as unknown as T;

/** The real video route over provider stand-ins; nothing leaves the process. */
export function createWorkflowVideoDispatch(options: {
  fal?: FalVideoGenerationProviderAdapter;
  helper: WorkflowEngineExecutorHelperService;
  polls?: Pick<VideoGenerationPollSchedulerService, 'schedule'>;
  prisma?: PrismaService;
  runModel: RunModel;
}): WorkflowVideoDispatchService {
  const generateTextToVideo = async (
    model: string,
    input: Record<string, unknown>,
    apiKey?: string,
    onStarted?: () => unknown,
    _isWebhookEnabled?: boolean,
    continuationId = '',
  ) => {
    await onStarted?.();
    return options.runModel(model, input, apiKey, continuationId);
  };
  const replicate = new ReplicateVideoGenerationProviderAdapter({
    generateTextToVideo,
  } as unknown as ReplicateService);
  return new WorkflowVideoDispatchService(
    options.helper,
    new VideoGenerationProviderDispatchService(
      absent(),
      options.fal ?? absent(),
      replicate,
      absent(),
      absent(),
      absent(),
      absent(),
      absent(),
    ),
    (options.polls ?? {
      schedule: async () => undefined,
    }) as VideoGenerationPollSchedulerService,
    options.prisma ?? ({} as PrismaService),
    createMockLogger(),
  );
}
