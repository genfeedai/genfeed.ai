import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { ContentOrchestrationModule } from '@api/services/content-orchestration/content-orchestration.module';
import { PipelineChargeService } from '@api/services/content-orchestration/pipeline-charge.service';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('ContentOrchestrationModule', () => {
  it.each([
    ['model prices', ModelCreditQuoteService],
    ['the work charge', WorkChargeService],
  ])('gives the pipeline charge %s', (_name, dependency) => {
    const needed: unknown[] = Reflect.getMetadata(
      'design:paramtypes',
      PipelineChargeService,
    );
    const imports: Array<object | undefined> = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      ContentOrchestrationModule,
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
