import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { Module } from '@nestjs/common';

@Module({
  // Nest builds a guard named in @UseGuards inside the module that uses it.
  exports: [AssignedBrandsGuard, BrandAccessModule, PrismaModule],
  imports: [BrandAccessModule, PrismaModule],
  providers: [AssignedBrandsGuard],
})
export class AssignedBrandsModule {}
