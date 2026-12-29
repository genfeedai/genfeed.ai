import { StripeCoreModule } from '@api/services/integrations/stripe/stripe-core.module';
import { Module } from '@nestjs/common';
import { CronAgentSignupCleanupService } from '@workers/crons/agent-signup-cleanup/cron.agent-signup-cleanup.service';

@Module({
  exports: [CronAgentSignupCleanupService],
  imports: [StripeCoreModule],
  providers: [CronAgentSignupCleanupService],
})
export class CronAgentSignupCleanupModule {}
