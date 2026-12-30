import { BillingAccountsController } from '@api/collections/billing-accounts/controllers/billing-accounts.controller';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { BillingPayerService } from '@api/collections/billing-accounts/services/billing-payer.service';
import { Module } from '@nestjs/common';

@Module({
  controllers: [BillingAccountsController],
  exports: [BillingAccountsService, BillingPayerService],
  providers: [BillingAccountsService, BillingPayerService],
})
export class BillingAccountsModule {}
