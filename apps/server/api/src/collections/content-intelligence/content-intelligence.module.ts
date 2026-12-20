import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { TextTaskModelModule } from '@api/services/text-task-model/text-task-model.module';
/**
 * Content Intelligence Module
 * AI-powered content analysis and generation: creator scraping, pattern extraction,
 * playbook building, and pattern-based content generation.
 */

import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { CreatorsController } from '@api/collections/content-intelligence/controllers/creators.controller';
import { GenerateController } from '@api/collections/content-intelligence/controllers/generate.controller';
import { PatternsController } from '@api/collections/content-intelligence/controllers/patterns.controller';
import { PlaybooksController } from '@api/collections/content-intelligence/controllers/playbooks.controller';
import { ContentGeneratorService } from '@api/collections/content-intelligence/services/content-generator.service';
import { ContentIntelligenceService } from '@api/collections/content-intelligence/services/content-intelligence.service';
import { ContentTextChargeService } from '@api/collections/content-intelligence/services/content-text-charge.service';
import { CreatorScraperService } from '@api/collections/content-intelligence/services/creator-scraper.service';
import { PatternAnalyzerService } from '@api/collections/content-intelligence/services/pattern-analyzer.service';
import { PatternStoreService } from '@api/collections/content-intelligence/services/pattern-store.service';
import { PlaybookBuilderService } from '@api/collections/content-intelligence/services/playbook-builder.service';
import { TopPerformerPromptContextService } from '@api/collections/content-intelligence/services/top-performer-prompt-context.service';
import { ContentPerformanceModule } from '@api/collections/content-performance/content-performance.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { MembersModule } from '@api/collections/members/members.module';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { AgentContextAssemblyModule } from '@api/services/agent-context-assembly/agent-context-assembly.module';
import { ContentHarnessModule } from '@api/services/harness/harness.module';
import { ApifyModule } from '@api/services/integrations/apify/apify.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { TwitterModule } from '@api/services/integrations/twitter/twitter.module';
import { TypedDecisionsModule } from '@api/services/typed-decisions/typed-decisions.module';
import { ConfigModule } from '@libs/config/config.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    CreatorsController,
    GenerateController,
    PatternsController,
    PlaybooksController,
  ],
  exports: [
    ContentGeneratorService,
    ContentIntelligenceService,
    ContentTextChargeService,
    CreatorScraperService,
    PatternAnalyzerService,
    PatternStoreService,
    PlaybookBuilderService,
    TopPerformerPromptContextService,
  ],
  imports: [
    TextTaskModelModule,
    PlatformSettingsModule,
    AgentContextAssemblyModule,
    ApiKeysModule,
    ApifyModule,
    BrandsCoreModule,
    ConfigModule,
    ContentPerformanceModule,
    ContentHarnessModule,
    CreditsModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    LlmDispatcherModule,
    MembersModule,
    PersonasCoreModule,
    TwitterModule,
    TypedDecisionsModule,
  ],
  providers: [
    ContentGeneratorService,
    ContentIntelligenceService,
    ContentTextChargeService,
    CreatorScraperService,
    PatternAnalyzerService,
    PatternStoreService,
    PlaybookBuilderService,
    TopPerformerPromptContextService,
  ],
})
export class ContentIntelligenceModule {}
