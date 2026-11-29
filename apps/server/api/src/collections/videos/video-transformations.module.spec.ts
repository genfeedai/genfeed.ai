import { VideoTransformationsModule } from '@api/collections/videos/video-transformations.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('VideoTransformationsModule', () => {
  // The effects, edits, gif, resize, lip-sync and reframe controllers take
  // AuthorizedMediaUrlService as @Optional(). Without this import Nest injects
  // undefined and every Mirror, Reverse, Trim and Repost request answers 500
  // "Authorized media issuer is unavailable".
  it('imports the module that provides AuthorizedMediaUrlService', () => {
    const imports =
      Reflect.getMetadata(
        MODULE_METADATA.IMPORTS,
        VideoTransformationsModule,
      ) ?? [];

    expect(imports).toContain(MediaUrlsModule);
  });
});
