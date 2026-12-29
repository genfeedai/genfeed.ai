import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { EvaluationReadModule } from '@api/collections/evaluations/evaluation-read.module';
import { IngredientExportsController } from '@api/collections/ingredients/controllers/ingredient-exports.controller';
import { IngredientExportService } from '@api/collections/ingredients/services/ingredient-export.service';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
/**
 * Ingredients Module
 * Content building blocks: manage videos, images, voices, music as reusable components.
Workflow execution, state management, and cross-content type operations.
 */

import { FoldersModule } from '@api/collections/folders/folders.module';
import { AdminGenerationReviewsController } from '@api/collections/ingredients/controllers/admin-generation-reviews.controller';
import { IngredientGenerationCostController } from '@api/collections/ingredients/controllers/ingredient-generation-cost.controller';
import { IngredientPerceptionController } from '@api/collections/ingredients/controllers/ingredient-perception.controller';
import { IngredientsController } from '@api/collections/ingredients/controllers/ingredients.controller';
import { IngredientsMovesController } from '@api/collections/ingredients/controllers/ingredients-moves.controller';
import { IngredientsOperationsController } from '@api/collections/ingredients/controllers/ingredients-operations.controller';
import { IngredientsRelationshipsController } from '@api/collections/ingredients/controllers/ingredients-relationships.controller';
import { IngredientsRestoreController } from '@api/collections/ingredients/controllers/ingredients-restore.controller';
import { IngredientsTagsController } from '@api/collections/ingredients/controllers/ingredients-tags.controller';
import { AdminGenerationReviewsService } from '@api/collections/ingredients/services/admin-generation-reviews.service';
import { IngredientBrandMoveService } from '@api/collections/ingredients/services/ingredient-brand-move.service';
import { IngredientCharacterFilterService } from '@api/collections/ingredients/services/ingredient-character-filter.service';
import { IngredientGenerationCancellationService } from '@api/collections/ingredients/services/ingredient-generation-cancellation.service';
import { IngredientGenerationCostService } from '@api/collections/ingredients/services/ingredient-generation-cost.service';
import { IngredientLineageService } from '@api/collections/ingredients/services/ingredient-lineage.service';
import { IngredientPerformanceService } from '@api/collections/ingredients/services/ingredient-performance.service';
import { IngredientReviewStateService } from '@api/collections/ingredients/services/ingredient-review-state.service';
import { IngredientStackService } from '@api/collections/ingredients/services/ingredient-stack.service';
import { IngredientTagsService } from '@api/collections/ingredients/services/ingredient-tags.service';
import { IngredientVersionsService } from '@api/collections/ingredients/services/ingredient-versions.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MembersModule } from '@api/collections/members/members.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { OutliersCoreModule } from '@api/collections/outliers/outliers-core.module';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { AssetAccessGuard } from '@api/guards/asset-access.guard';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { MediaPerceptionModule } from '@api/services/media-perception/media-perception.module';
import { ModerationModule } from '@api/services/moderation/moderation.module';
import { FailedGenerationModule } from '@api/shared/services/failed-generation/failed-generation.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    AdminGenerationReviewsController,
    IngredientsController,
    IngredientsMovesController,
    IngredientsOperationsController,
    IngredientsRelationshipsController,
    IngredientsRestoreController,
    IngredientExportsController,
    IngredientGenerationCostController,
    IngredientPerceptionController,
    IngredientsTagsController,
  ],
  exports: [
    IngredientCharacterFilterService,
    IngredientGenerationCancellationService,
    IngredientTagsService,
    IngredientsService,
  ],
  imports: [
    BrandAccessModule,
    EvaluationReadModule,
    FilesClientModule,
    MediaUrlsModule,
    FoldersModule,
    FailedGenerationModule,
    MembersModule,
    MetadataModule,
    MediaPerceptionModule,
    ModerationModule,
    OutliersCoreModule,
    PersonasCoreModule,
    FalModule,
    ReplicateModule,
  ],
  providers: [
    AdminGenerationReviewsService,
    AssetAccessGuard,
    IngredientBrandMoveService,
    IngredientCharacterFilterService,
    IngredientExportService,
    IngredientGenerationCancellationService,
    IngredientGenerationCostService,
    IngredientLineageService,
    IngredientVersionsService,
    IngredientPerformanceService,
    IngredientReviewStateService,
    IngredientStackService,
    IngredientTagsService,
    IngredientsService,
  ],
})
export class IngredientsModule {}
