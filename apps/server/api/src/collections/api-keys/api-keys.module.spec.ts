import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { CommonModule } from '@api/common/common.module';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('ApiKeysModule', () => {
  it('should be defined', () => {
    expect(ApiKeysModule).toBeDefined();
  });

  it('imports the membership cache the API key service depends on', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, ApiKeysModule),
    ).toContain(CommonModule);
  });
});
