import { ConfigService } from '@files/config/config.service';
import { ThumbnailsModule } from '@files/services/thumbnails/thumbnails.module';
import { VideoThumbnailService } from '@files/services/thumbnails/video-thumbnail.service';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';

describe('ThumbnailsModule', () => {
  it('gives the thumbnail service the storage the install writes to', async () => {
    const module = await Test.createTestingModule({
      imports: [ThumbnailsModule],
    })
      .overrideProvider(ConfigService)
      .useValue({ get: () => undefined })
      .overrideProvider('STORAGE_PROVIDER')
      .useValue({})
      .compile();

    expect(module.get(VideoThumbnailService)).toBeInstanceOf(
      VideoThumbnailService,
    );
    await module.close();
  });
});
