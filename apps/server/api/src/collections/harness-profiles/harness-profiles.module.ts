import { HarnessProfilesController } from '@api/collections/harness-profiles/controllers/harness-profiles.controller';
import { HarnessRuleRewriteController } from '@api/collections/harness-profiles/controllers/harness-rule-rewrite.controller';
import { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import { HarnessRuleRewriteService } from '@api/collections/harness-profiles/services/harness-rule-rewrite.service';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [HarnessProfilesController, HarnessRuleRewriteController],
  exports: [HarnessProfilesService, HarnessRuleRewriteService],
  imports: [LlmDispatcherModule, LoggerModule],
  providers: [HarnessProfilesService, HarnessRuleRewriteService],
})
export class HarnessProfilesModule {}
