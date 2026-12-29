import { ByokModule } from '@api/services/byok/byok.module';
import 'reflect-metadata';
import { ModelsModule } from '@api/collections/models/models.module';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('ModelsModule', () => {
  it('provides the credential lookup used to keep provider routing on a workspace key', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, ModelsModule),
    ).toContain(ByokModule);
  });
  it('gives settings and brands the check for saved default models', () => {
    for (const list of [MODULE_METADATA.PROVIDERS, MODULE_METADATA.EXPORTS]) {
      expect(Reflect.getMetadata(list, ModelsModule)).toContain(
        DefaultModelFieldsService,
      );
    }
  });
});
