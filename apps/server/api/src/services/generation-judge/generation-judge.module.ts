import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { GenerationJudgeListener } from '@api/services/generation-judge/generation-judge.listener';
import { GenerationJudgeService } from '@api/services/generation-judge/generation-judge.service';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/**
 * Events are process-local and renders settle in both the API and the workers,
 * so every process imports this module; it is the only place the listener is
 * provided, so each process subscribes once.
 */
@Module({
  imports: [FilesClientModule, LoggerModule],
  providers: [GenerationJudgeListener, GenerationJudgeService],
})
export class GenerationJudgeModule {}
