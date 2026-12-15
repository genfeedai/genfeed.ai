import { PostGroupsModule } from '@api/collections/post-groups/post-groups.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('PostGroupsModule', () => {
  it('imports the media URLs module that signs batch review media', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, PostGroupsModule),
    ).toContain(MediaUrlsModule);
  });
});
