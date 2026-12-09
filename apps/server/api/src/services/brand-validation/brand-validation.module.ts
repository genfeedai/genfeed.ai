import { BrandValidationService } from '@api/services/brand-validation/brand-validation.service';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [BrandValidationService],
  imports: [FilesClientModule],
  providers: [BrandValidationService],
})
export class BrandValidationModule {}
