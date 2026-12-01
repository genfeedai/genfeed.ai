import { LearningAccountService } from '@api/collections/content-learning/services/learning-account.service';
import { LearningBaselineMaterializationService } from '@api/collections/content-learning/services/learning-baseline-materialization.service';
import { LearningCheckpointService } from '@api/collections/content-learning/services/learning-checkpoint.service';
import { LearningDatasetService } from '@api/collections/content-learning/services/learning-dataset.service';
import { LearningDecisionService } from '@api/collections/content-learning/services/learning-decision.service';
import { LearningDependencyService } from '@api/collections/content-learning/services/learning-dependency.service';
import { LearningExperimentService } from '@api/collections/content-learning/services/learning-experiment.service';
import { LearningExperimentEvidenceService } from '@api/collections/content-learning/services/learning-experiment-evidence.service';
import { LearningOperationService } from '@api/collections/content-learning/services/learning-operation.service';
import { LearningPilotEnrollmentService } from '@api/collections/content-learning/services/learning-pilot-enrollment.service';
import { LearningPolicyService } from '@api/collections/content-learning/services/learning-policy.service';
import { LearningPromptSlotOutcomeService } from '@api/collections/content-learning/services/learning-prompt-slot-outcome.service';
import { LearningReleaseService } from '@api/collections/content-learning/services/learning-release.service';
import { LearningRewardService } from '@api/collections/content-learning/services/learning-reward.service';
import { LearningRunService } from '@api/collections/content-learning/services/learning-run.service';
import { LearningRunControlService } from '@api/collections/content-learning/services/learning-run-control.service';
import { LearningScopeStateService } from '@api/collections/content-learning/services/learning-scope-state.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { Module } from '@nestjs/common';
@Module({
  imports: [PrismaModule],
  providers: [
    LearningExperimentService,
    LearningExperimentEvidenceService,
    LearningAccountService,
    LearningDecisionService,
    LearningCheckpointService,
    LearningBaselineMaterializationService,
    LearningRewardService,
    LearningPilotEnrollmentService,
    LearningPolicyService,
    LearningPromptSlotOutcomeService,
    LearningDatasetService,
    LearningRunControlService,
    LearningRunService,
    LearningReleaseService,
    LearningDependencyService,
    LearningOperationService,
    LearningScopeStateService,
  ],
  exports: [
    LearningExperimentService,
    LearningExperimentEvidenceService,
    LearningAccountService,
    LearningDecisionService,
    LearningCheckpointService,
    LearningBaselineMaterializationService,
    LearningRewardService,
    LearningPilotEnrollmentService,
    LearningPolicyService,
    LearningPromptSlotOutcomeService,
    LearningDatasetService,
    LearningRunService,
    LearningReleaseService,
    LearningDependencyService,
    LearningOperationService,
    LearningScopeStateService,
  ],
})
export class ContentLearningCoreModule {}
