import { WorkflowCatalogPinService } from '@api/collections/workflows/services/workflow-catalog-pin.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/**
 * Applies the stored catalog refresh to the template list at start and keeps
 * it current. Its own module so the admin refresh and the app share one
 * instance without importing the whole workflows module.
 */
@Module({
  exports: [WorkflowCatalogPinService],
  imports: [LoggerModule, PrismaModule],
  providers: [WorkflowCatalogPinService],
})
export class WorkflowCatalogPinModule {}
