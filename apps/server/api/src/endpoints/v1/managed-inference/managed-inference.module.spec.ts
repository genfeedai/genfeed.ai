import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { ManagedInferenceModule } from '@api/endpoints/v1/managed-inference/managed-inference.module';
import { ManagedInferenceService } from '@api/endpoints/v1/managed-inference/managed-inference.service';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('ManagedInferenceModule', () => {
  it.each([
    ['model prices', ModelCreditQuoteService],
    ['charges', WorkChargeService],
  ])('gives managed inference %s', (_name, dependency) => {
    const needed: unknown[] = Reflect.getMetadata(
      'design:paramtypes',
      ManagedInferenceService,
    );
    const imports: Array<object | undefined> = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      ManagedInferenceModule,
    );
    // An import cycle would leave an undefined entry here.
    expect(imports).not.toContain(undefined);
    const exported = imports.flatMap((imported) =>
      typeof imported === 'function'
        ? (Reflect.getMetadata(MODULE_METADATA.EXPORTS, imported) ?? [])
        : [],
    );

    expect(needed).toContain(dependency);
    expect(exported).toContain(dependency);
  });
});
