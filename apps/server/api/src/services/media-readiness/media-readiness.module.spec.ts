import { MediaReadinessModule } from '@api/services/media-readiness/media-readiness.module';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

/**
 * Readiness probes the signed URL the platform will download, so Nest must be
 * able to resolve the issuer from one of this module's imports.
 */
describe('MediaReadinessModule', () => {
  it('imports a module that exports the authorized media URL issuer', () => {
    const imports: object[] =
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, MediaReadinessModule) ?? [];
    const exported = imports.flatMap(
      (entry) => Reflect.getMetadata(MODULE_METADATA.EXPORTS, entry) ?? [],
    );

    expect(exported).toContain(AuthorizedMediaUrlService);
  });
});
