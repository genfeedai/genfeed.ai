import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { BrandAssetAutofillListener } from '@api/collections/brands/listeners/brand-asset-autofill.listener';
import { BrandAssetAutofillService } from '@api/collections/brands/services/brand-asset-autofill.service';
import { BrandCoverStyleService } from '@api/collections/brands/services/brand-cover-style.service';
import { BrandDataMapper } from '@api/collections/brands/services/brand-data.mapper';
import { BrandFontAssetsService } from '@api/collections/brands/services/brand-font-assets.service';
import { BrandGenerationService } from '@api/collections/brands/services/brand-generation.service';
import { BrandKitAssetsService } from '@api/collections/brands/services/brand-kit-assets.service';
import { BrandKitDraftService } from '@api/collections/brands/services/brand-kit-draft.service';
import { BrandLifecycleService } from '@api/collections/brands/services/brand-lifecycle.service';
import { BrandOperatorWatermarkService } from '@api/collections/brands/services/brand-operator-watermark.service';
import { BrandOsPreviewService } from '@api/collections/brands/services/brand-os-preview.service';
import { BrandOsRevisionsService } from '@api/collections/brands/services/brand-os-revisions.service';
import { BrandOsScanService } from '@api/collections/brands/services/brand-os-scan.service';
import { BrandReachService } from '@api/collections/brands/services/brand-reach.service';
import { BrandRelocationService } from '@api/collections/brands/services/brand-relocation.service';
import { BrandVoiceCorpusService } from '@api/collections/brands/services/brand-voice-corpus.service';
import { BrandWatermarkLogoService } from '@api/collections/brands/services/brand-watermark-logo.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { DefaultRecurringContentService } from '@api/collections/brands/services/default-recurring-content.service';
import { SystemBrandService } from '@api/collections/brands/services/system-brand.service';
import { SkillsCoreModule } from '@api/collections/skills/skills-core.module';
import { AutonomousProducerInstallModule } from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.module';
import { CommonModule } from '@api/common/common.module';
import { BrandScraperModule } from '@api/services/brand-scraper/brand-scraper.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { HeyGenModule } from '@api/services/integrations/heygen/heygen.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { Module } from '@nestjs/common';

/**
 * Brand persistence and kit primitives. Media/workflow HTTP modules import this
 * instead of BrandsModule so they do not close a collection ring.
 * Prompt generation and scrape-persist stay on BrandsModule — they need
 * Credits/Models/Replicate and Links/Organizations, which are not leaves.
 */
@Module({
  exports: [
    BrandReachService,
    BrandRelocationService,
    BrandAssetAutofillService,
    BrandKitAssetsService,
    BrandScraperModule,
    BrandsService,
    DefaultRecurringContentService,
    BrandCoverStyleService,
    BrandDataMapper,
    BrandOsPreviewService,
    BrandOperatorWatermarkService,
    BrandOsRevisionsService,
    BrandOsScanService,
    BrandFontAssetsService,
    BrandVoiceCorpusService,
    SystemBrandService,
  ],
  imports: [
    AutonomousProducerInstallModule,
    BrandAccessModule,
    HeyGenModule,
    CommonModule,
    BrandScraperModule,
    FilesClientModule,
    LlmDispatcherModule,
    SkillsCoreModule,
  ],
  providers: [
    BrandAssetAutofillListener,
    BrandAssetAutofillService,
    BrandsService,
    DefaultRecurringContentService,
    BrandGenerationService,
    BrandKitAssetsService,
    BrandKitDraftService,
    BrandLifecycleService,
    BrandOsPreviewService,
    BrandOperatorWatermarkService,
    BrandOsRevisionsService,
    BrandOsScanService,
    BrandFontAssetsService,
    BrandReachService,
    BrandRelocationService,
    BrandCoverStyleService,
    BrandDataMapper,
    BrandVoiceCorpusService,
    BrandWatermarkLogoService,
    SystemBrandService,
  ],
})
export class BrandsCoreModule {}
