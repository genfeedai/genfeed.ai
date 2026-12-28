import { ServerFunnelCaptureModule } from '@api/services/analytics/server-funnel-capture.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { FinishedVideoCheckService } from '@api/services/generation-judge/finished-video-check.service';
import { GenerationJudgeListener } from '@api/services/generation-judge/generation-judge.listener';
import { GenerationJudgeService } from '@api/services/generation-judge/generation-judge.service';
import { MediaVendorCostModule } from '@api/services/media-vendor-cost/media-vendor-cost.module';
import { OutputCheckBudgetModule } from '@api/services/output-check/output-check-budget.module';
import { WhisperModule } from '@api/services/whisper/whisper.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/**
 * Events are process-local and renders settle in both the API and the workers,
 * so every process imports this module; it is the only place the listener is
 * provided, so each process subscribes once.
 */
@Module({
  imports: [
    FilesClientModule,
    LoggerModule,
    MediaVendorCostModule,
    OutputCheckBudgetModule,
    ServerFunnelCaptureModule,
    WhisperModule,
  ],
  providers: [
    FinishedVideoCheckService,
    GenerationJudgeListener,
    GenerationJudgeService,
  ],
})
export class GenerationJudgeModule {}
