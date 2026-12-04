import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { ContextEmbeddingCoreModule } from '@api/collections/contexts/context-embedding-core.module';
import { ContentHarnessService } from '@api/services/harness/harness.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { HarnessReviewFeedbackService } from '@api/services/harness/harness-review-feedback.service';
import { HarnessWinnerPromotionService } from '@api/services/harness/harness-winner-promotion.service';
import { TextGenerationReceiptService } from '@api/services/harness/text-generation-receipt.service';
import { ConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/**
 * Brand taste + content memory for generation.
 * Content memory is Postgres pgvector via ContextsModule (no separate vector product).
 */
@Module({
  exports: [
    ContentHarnessService,
    HarnessGenerationService,
    HarnessReviewFeedbackService,
    HarnessWinnerPromotionService,
    TextGenerationReceiptService,
  ],
  imports: [
    ContextEmbeddingCoreModule,
    BrandAccessModule,
    ConfigModule,
    LoggerModule,
  ],
  providers: [
    ContentHarnessService,
    HarnessGenerationService,
    HarnessReviewFeedbackService,
    HarnessWinnerPromotionService,
    TextGenerationReceiptService,
  ],
})
export class ContentHarnessModule {}
