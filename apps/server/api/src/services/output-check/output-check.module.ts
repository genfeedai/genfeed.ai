import { ServerFunnelCaptureModule } from '@api/services/analytics/server-funnel-capture.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { OutputCheckBudgetModule } from '@api/services/output-check/output-check-budget.module';
import { ScriptCheckService } from '@api/services/output-check/script-check.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [ScriptCheckService],
  imports: [
    LlmDispatcherModule,
    LoggerModule,
    OutputCheckBudgetModule,
    PrismaModule,
    ServerFunnelCaptureModule,
  ],
  providers: [ScriptCheckService],
})
export class OutputCheckModule {}
