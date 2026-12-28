import { OutputCheckBudgetService } from '@api/services/output-check/output-check-budget.service';
import { Module } from '@nestjs/common';

@Module({
  exports: [OutputCheckBudgetService],
  providers: [OutputCheckBudgetService],
})
export class OutputCheckBudgetModule {}
