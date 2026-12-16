import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { ImagesCoreModule } from '@api/collections/images/images-core.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { StillBrandLayerListener } from '@api/services/still-brand-layer/still-brand-layer.listener';
import { StillBrandLayerService } from '@api/services/still-brand-layer/still-brand-layer.service';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/**
 * Events are process-local and stills settle in both the API and the workers,
 * so every process imports this module; it is the only place the listener is
 * provided, so each process subscribes once.
 */
@Module({
  imports: [
    BrandsCoreModule,
    FilesClientModule,
    ImagesCoreModule,
    LoggerModule,
    MetadataModule,
  ],
  providers: [StillBrandLayerListener, StillBrandLayerService],
})
export class StillBrandLayerModule {}
