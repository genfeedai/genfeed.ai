import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [AssignedBrandsGuard],
  imports: [BrandAccessModule, PrismaModule],
  providers: [AssignedBrandsGuard],
})
export class AssignedBrandsModule {}
