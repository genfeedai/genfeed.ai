import { ClipperProjectsModule } from '@api/collections/clipper-projects/clipper-projects.module';
import { PublicYoutubeClipperClaimService } from '@api/collections/clipper-projects/services/public-youtube-clipper-claim.service';
import { PublicYoutubeClipperLibraryService } from '@api/collections/clipper-projects/services/public-youtube-clipper-library.service';
import { PresignedUploadService } from '@api/services/uploads/presigned-upload.service';
import { MODULE_METADATA } from '@nestjs/common/constants';

function dependencies(service: object): unknown[] {
  return Reflect.getMetadata('design:paramtypes', service);
}

/**
 * Claiming a free clip saves it to the Library, so the module has to supply
 * the saving service and the upload service behind it.
 */
describe('ClipperProjectsModule', () => {
  it('gives the claim the service that saves clips to the Library', () => {
    const providers: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      ClipperProjectsModule,
    );

    expect(dependencies(PublicYoutubeClipperClaimService)).toContain(
      PublicYoutubeClipperLibraryService,
    );
    expect(providers).toContain(PublicYoutubeClipperLibraryService);
  });

  it('gives the Library service the uploads it registers videos with', () => {
    const imports: Array<object | undefined> = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      ClipperProjectsModule,
    );
    // An import cycle would leave an undefined entry here.
    expect(imports).not.toContain(undefined);
    const exported = imports.flatMap((imported) =>
      typeof imported === 'function'
        ? (Reflect.getMetadata(MODULE_METADATA.EXPORTS, imported) ?? [])
        : [],
    );

    expect(dependencies(PublicYoutubeClipperLibraryService)).toContain(
      PresignedUploadService,
    );
    expect(exported).toContain(PresignedUploadService);
  });
});
