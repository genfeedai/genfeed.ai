import { BrandCopyCheckService } from '@api/services/brand-copy-check/brand-copy-check.service';
import { BrandPublishPolicyModule } from '@api/services/brand-publish-policy/brand-publish-policy.module';
import { ContentHarnessModule } from '@api/services/harness/harness.module';
import { Module } from '@nestjs/common';

/** The deterministic brand check run on copy an agent wrote itself. */
@Module({
  exports: [BrandCopyCheckService],
  imports: [BrandPublishPolicyModule, ContentHarnessModule],
  providers: [BrandCopyCheckService],
})
export class BrandCopyCheckModule {}
