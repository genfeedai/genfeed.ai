import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { TagsModule } from '@api/collections/tags/tags.module';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('TagsModule', () => {
  it('should be defined', () => {
    expect(TagsModule).toBeDefined();
  });

  it('provides the brand access the Library tag list checks', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, TagsModule)).toContain(
      BrandAccessModule,
    );
  });
});
