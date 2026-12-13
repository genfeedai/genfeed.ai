import { TrendThumbnailService } from '@api/collections/trends/services/modules/trend-thumbnail.service';
import { TrendsModule } from '@api/collections/trends/trends.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { describe, expect, it } from 'vitest';

describe('TrendsModule', () => {
  it('should be defined', () => {
    expect(TrendsModule).toBeDefined();
  });

  // Scrapes copy TikTok covers to storage, so the module must provide the
  // copier and import the files client it uploads through.
  it('wires the thumbnail copier to the files client', () => {
    expect(Reflect.getMetadata('providers', TrendsModule)).toContain(
      TrendThumbnailService,
    );
    expect(Reflect.getMetadata('imports', TrendsModule)).toContain(
      FilesClientModule,
    );
  });
});
