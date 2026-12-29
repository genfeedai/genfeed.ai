import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { ConversationModelChoiceService } from '@api/services/router/conversation-model-choice.service';
import { DefaultGenerationAffordabilityService } from '@api/services/router/default-generation-affordability.service';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { ModelOutcomeFeedbackService } from '@api/services/router/model-outcome-feedback.service';
import { PromptFitService } from '@api/services/router/prompt-fit.service';
import { RouterController } from '@api/services/router/router.controller';
import { RouterService } from '@api/services/router/router.service';
import { RoutingSignalsService } from '@api/services/router/routing-signals.service';
import { VideoLengthGateService } from '@api/services/router/video-length-gate.service';
import { TypedDecisionsModule } from '@api/services/typed-decisions/typed-decisions.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [RouterController],
  exports: [
    AgentGenerationEstimateService,
    ConversationModelChoiceService,
    DefaultGenerationAffordabilityService,
    MediaTaskModelService,
    RouterService,
    VideoLengthGateService,
  ],
  imports: [
    BrandAccessModule,
    PersonasCoreModule,
    LoggerModule,
    ModelsModule,
    OrganizationModuleAccessModule,
    OrganizationSettingsModule,
    PrismaModule,
    PromptBuilderModule,
    TypedDecisionsModule,
  ],
  providers: [
    AgentGenerationEstimateService,
    ConversationModelChoiceService,
    DefaultGenerationAffordabilityService,
    MediaTaskModelService,
    ModelOutcomeFeedbackService,
    PromptFitService,
    RouterService,
    RoutingSignalsService,
    VideoLengthGateService,
  ],
})
export class RouterModule {}
