import { VideoFrameSamplerService } from '@api/services/content-quality/video-frame-sampler.service';
import { createEvaluationsCompletionBridge } from './production-evaluation-bridge';
/**
 * Runs the production text evaluations with global database templates and
 * anonymised context. The bridge preserves free-text decoding and passes the
 * raw answer through the production parser, including persuasion.
 */

import { EvaluationsOperationsService } from '@api/collections/evaluations/services/evaluations-operations.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { ConfigModule } from '@libs/config/config.module';
import { ConfigService } from '@libs/config/config.service';
import { LoggerModule } from '@libs/logger/logger.module';
import {
  buildBullMQConnection,
  parseRedisConnectionForWorkload,
  RedisWorkload,
} from '@libs/redis/redis-connection.utils';
import { BullModule } from '@nestjs/bullmq';
import { type DynamicModule, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SpendCapExceededError } from '../spend';
import { evaluationsResultSchema } from './contracts';
import type {
  ArmCallResult,
  EvaluationsScorerOptions,
  EvaluationsScorerPort,
} from './types';

@Module({})
class CalibrationEvaluationsModule {}

export async function createLiveEvaluationsScorer(
  options: EvaluationsScorerOptions,
): Promise<EvaluationsScorerPort> {
  const bridge = createEvaluationsCompletionBridge(options);
  const dynamicModule: DynamicModule = {
    module: CalibrationEvaluationsModule,
    imports: [
      ConfigModule,
      LoggerModule,
      PrismaModule,
      BullModule.forRootAsync({
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (configService: ConfigService) => ({
          connection: buildBullMQConnection(
            parseRedisConnectionForWorkload(configService, RedisWorkload.QUEUE),
          ),
        }),
      }),
      PlatformSettingsModule,
      PromptBuilderModule,
    ],
    providers: [
      EvaluationsOperationsService,
      VideoFrameSamplerService,
      { provide: ReplicateService, useValue: bridge },
      { provide: ModelsService, useValue: {} },
      { provide: FilesClientService, useValue: {} },
      { provide: MediaUrlService, useValue: {} },
    ],
  };
  const app = await NestFactory.createApplicationContext(dynamicModule, {
    logger: ['error', 'warn'],
  });
  const service = app.get(EvaluationsOperationsService);

  return {
    async close() {
      await app.close();
    },
    async score({ model, output, row }): Promise<ArmCallResult> {
      bridge.reset();
      bridge.activeModel = model;
      bridge.activeRowId = row.id;
      try {
        const result =
          row.contentKind === 'article'
            ? await service.evaluateArticle(output, {}, '')
            : await service.evaluatePost(output, {}, '');
        if (bridge.lastFatal !== null) {
          throw bridge.lastFatal;
        }
        const parsed = evaluationsResultSchema.safeParse(result);
        if (!parsed.success) {
          return {
            brandScore: null,
            callId: bridge.lastCallId,
            failure: 'evaluations result did not match evaluationsResultSchema',
            nativeScore: null,
          };
        }
        return {
          brandScore: parsed.data.scores.brand?.overall ?? null,
          callId: bridge.lastCallId,
          failure: null,
          nativeScore: parsed.data.overallScore,
        };
      } catch (error: unknown) {
        if (bridge.lastFatal !== null) {
          throw bridge.lastFatal;
        }
        if (error instanceof SpendCapExceededError) {
          throw error;
        }
        return {
          brandScore: null,
          callId: bridge.lastCallId,
          failure: error instanceof Error ? error.message : String(error),
          nativeScore: null,
        };
      }
    },
  };
}
