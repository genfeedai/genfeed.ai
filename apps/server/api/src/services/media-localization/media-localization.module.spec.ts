import { MediaLocalizationModule } from '@api/services/media-localization/media-localization.module';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

/**
 * The localization service signs the links it hands to renderers, so Nest must
 * be able to resolve the signer from one of this module's imports.
 */
describe('MediaLocalizationModule', () => {
  it('imports a module that exports the media link signer', () => {
    const exported = (MediaLocalizationModule.imports ?? []).flatMap((entry) =>
      typeof entry === 'function'
        ? (Reflect.getMetadata(MODULE_METADATA.EXPORTS, entry) ?? [])
        : [],
    );

    expect(exported).toContain(MediaUrlService);
  });
});
