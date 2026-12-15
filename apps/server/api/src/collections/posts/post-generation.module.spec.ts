import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { PostGenerationModule } from '@api/collections/posts/post-generation.module';
import { PostWritingModelService } from '@api/collections/posts/services/post-writing-model.service';
import { describe, expect, it } from 'vitest';

describe('PostGenerationModule', () => {
  // Posts are written on the saved model, so the module must provide the
  // resolver and import the organization settings it reads.
  it('wires the writing model resolver to organization settings', () => {
    expect(Reflect.getMetadata('providers', PostGenerationModule)).toContain(
      PostWritingModelService,
    );
    expect(Reflect.getMetadata('imports', PostGenerationModule)).toContain(
      OrganizationSettingsModule,
    );
  });
});
