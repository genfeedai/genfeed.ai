import { ServerFunnelCaptureModule } from '@api/services/analytics/server-funnel-capture.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { OutputCheckBudgetService } from '@api/services/output-check/output-check-budget.service';
import { ScriptCheckService } from '@api/services/output-check/script-check.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [OutputCheckBudgetService, ScriptCheckService],
  imports: [
    LlmDispatcherModule,
    LoggerModule,
    PrismaModule,
    ServerFunnelCaptureModule,
  ],
  providers: [OutputCheckBudgetService, ScriptCheckService],
})
export class OutputCheckModule {}
