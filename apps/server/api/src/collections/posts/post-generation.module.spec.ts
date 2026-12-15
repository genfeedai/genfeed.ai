import { PostGenerationModule } from '@api/collections/posts/post-generation.module';
import { TextTaskModelModule } from '@api/services/text-task-model/text-task-model.module';
import { describe, expect, it } from 'vitest';

describe('PostGenerationModule', () => {
  it('imports the resolver that picks the saved writing model', () => {
    expect(Reflect.getMetadata('imports', PostGenerationModule)).toContain(
      TextTaskModelModule,
    );
  });
});
