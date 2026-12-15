import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { AdPerformanceModule } from '@api/collections/ad-performance/ad-performance.module';
import { CreativePatternsModule } from '@api/collections/creative-patterns/creative-patterns.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { AdsDiscoveryService } from '@api/endpoints/ads-research/ads-discovery.service';
import { AdsLiveSearchService } from '@api/endpoints/ads-research/ads-live-search.service';
import { AdsResearchController } from '@api/endpoints/ads-research/ads-research.controller';
import { AdsResearchService } from '@api/endpoints/ads-research/ads-research.service';
import { AdsResearchImportService } from '@api/endpoints/ads-research/ads-research-import.service';
import { AdsGatewayModule } from '@api/services/ads-gateway/ads-gateway.module';
import { AgentSourceIngestModule } from '@api/services/agent-source-ingest/agent-source-ingest.module';
import { CacheModule } from '@api/services/cache/cache.module';
import { PaidCreativeResearchModule } from '@api/services/paid-creative-research/paid-creative-research.module';
import { ResearchAccessModule } from '@api/services/research-access/research-access.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AdsResearchController],
  exports: [AdsResearchService],
  imports: [
    AdPerformanceModule,
    BrandAccessModule,
    CacheModule,
    CreativePatternsModule,
    CredentialsCoreModule,
    AdsGatewayModule,
    AgentSourceIngestModule,
    LoggerModule,
    PaidCreativeResearchModule,
    ResearchAccessModule,
    WorkflowsCoreModule,
  ],
  providers: [
    AdsResearchService,
    AdsDiscoveryService,
    AdsLiveSearchService,
    AdsResearchImportService,
  ],
})
export class AdsResearchModule {}
