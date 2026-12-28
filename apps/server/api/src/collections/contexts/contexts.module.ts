import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { ContextEmbeddingCoreModule } from '@api/collections/contexts/context-embedding-core.module';
/**
 * Contexts Module
 * Brand knowledge storage and semantic retrieval for direct context injection.
 */
import { ContextsController } from '@api/collections/contexts/controllers/contexts.controller';
import { KnowledgeSourceGovernanceController } from '@api/collections/contexts/controllers/knowledge-source-governance.controller';
import { KnowledgeSourceUploadsController } from '@api/collections/contexts/controllers/knowledge-source-uploads.controller';
import { KnowledgeSourcesController } from '@api/collections/contexts/controllers/knowledge-sources.controller';
import { KnowledgeSpacesController } from '@api/collections/contexts/controllers/knowledge-spaces.controller';
import { ContextsService } from '@api/collections/contexts/services/contexts.service';
import { KnowledgeCaptureService } from '@api/collections/contexts/services/knowledge-capture.service';
import { KnowledgeConflictLookupService } from '@api/collections/contexts/services/knowledge-conflict-lookup.service';
import { KnowledgeContentRetrievalService } from '@api/collections/contexts/services/knowledge-content-retrieval.service';
import { KnowledgeContextCoverageService } from '@api/collections/contexts/services/knowledge-context-coverage.service';
import { KnowledgeReceiptVerifierService } from '@api/collections/contexts/services/knowledge-receipt-verifier.service';
import { KnowledgeRecordsService } from '@api/collections/contexts/services/knowledge-records.service';
import { KnowledgeRefreshService } from '@api/collections/contexts/services/knowledge-refresh.service';
import { KnowledgeSelectionService } from '@api/collections/contexts/services/knowledge-selection.service';
import { KnowledgeSourceIngestService } from '@api/collections/contexts/services/knowledge-source-ingest.service';
import { KnowledgeSourceIngestWorkflowService } from '@api/collections/contexts/services/knowledge-source-ingest-workflow.service';
import { KnowledgeTranscriptIngestService } from '@api/collections/contexts/services/knowledge-transcript-ingest.service';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { MembersModule } from '@api/collections/members/members.module';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { OpenRouterModule } from '@api/services/integrations/openrouter/openrouter.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { RouterModule } from '@api/services/router/router.module';
import { SpeechToTextModule } from '@api/services/speech-to-text/speech-to-text.module';
import { ConfigModule } from '@libs/config/config.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    ContextsController,
    KnowledgeSourceGovernanceController,
    KnowledgeSourceUploadsController,
    KnowledgeSourcesController,
    KnowledgeSpacesController,
  ],
  exports: [
    ContextEmbeddingCoreModule,
    KnowledgeRecordsService,
    ContextsService,
    KnowledgeContentRetrievalService,
    KnowledgeSourceIngestService,
    KnowledgeSourceIngestWorkflowService,
    KnowledgeCaptureService,
    KnowledgeRefreshService,
    KnowledgeSelectionService,
    KnowledgeContextCoverageService,
    KnowledgeReceiptVerifierService,
    KnowledgeConflictLookupService,
    KnowledgeTranscriptIngestService,
  ],
  imports: [
    ContextEmbeddingCoreModule,
    BrandAccessModule,
    ByokModule,
    ConfigModule,
    CreditsModule,
    MembersModule,
    OpenRouterModule,
    ReplicateModule,
    RouterModule,
    SpeechToTextModule,
    WorkflowsCoreModule,
  ],
  providers: [
    KnowledgeRecordsService,
    ContextsService,
    KnowledgeContentRetrievalService,
    KnowledgeSourceIngestService,
    KnowledgeSourceIngestWorkflowService,
    KnowledgeCaptureService,
    KnowledgeRefreshService,
    KnowledgeSelectionService,
    KnowledgeContextCoverageService,
    KnowledgeReceiptVerifierService,
    KnowledgeConflictLookupService,
    KnowledgeTranscriptIngestService,
  ],
})
export class ContextsModule {}
