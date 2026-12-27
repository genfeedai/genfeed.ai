import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { ArticlesModule } from '@api/collections/articles/articles.module';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('ArticlesModule', () => {
  it('gives its controllers the rule for who may publish', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, ArticlesModule),
    ).toContain(BrandAccessModule);
  });
});
