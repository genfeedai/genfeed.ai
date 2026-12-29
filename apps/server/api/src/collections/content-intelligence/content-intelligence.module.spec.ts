import { ContentIntelligenceModule } from '@api/collections/content-intelligence/content-intelligence.module';
import { ContentTextChargeService } from '@api/collections/content-intelligence/services/content-text-charge.service';
import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('ContentIntelligenceModule', () => {
  it('can charge for text and lets workflows use the same charge', () => {
    const imports: Array<object | undefined> = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      ContentIntelligenceModule,
    );
    // An import cycle would leave an undefined entry here.
    expect(imports).not.toContain(undefined);
    const available = imports.flatMap((imported) =>
      typeof imported === 'function'
        ? (Reflect.getMetadata(MODULE_METADATA.EXPORTS, imported) ?? [])
        : [],
    );

    expect(available).toContain(WorkChargeService);
    expect(
      Reflect.getMetadata(MODULE_METADATA.EXPORTS, ContentIntelligenceModule),
    ).toContain(ContentTextChargeService);
  });
});
