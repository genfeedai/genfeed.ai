import { CommonModule } from '@api/common/common.module';
import { MembershipAccessCacheService } from '@api/common/services/membership-access-cache.service';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('CommonModule', () => {
  it.each([MODULE_METADATA.PROVIDERS, MODULE_METADATA.EXPORTS])(
    'lists the membership access cache in its %s',
    (key) => {
      expect(Reflect.getMetadata(key, CommonModule)).toContain(
        MembershipAccessCacheService,
      );
    },
  );
});
