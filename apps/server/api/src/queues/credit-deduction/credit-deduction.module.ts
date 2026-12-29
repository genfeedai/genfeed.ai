import { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import { CREDIT_DEDUCTION_QUEUE } from '@genfeedai/contracts/queue';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

@Module({
  exports: [CreditDeductionQueueService],
  imports: [
    BullModule.registerQueue({
      defaultJobOptions: {
        removeOnComplete: 100,
      },
      name: CREDIT_DEDUCTION_QUEUE,
    }),
  ],
  providers: [CreditDeductionQueueService],
})
export class CreditDeductionModule {}
