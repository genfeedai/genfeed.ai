import { AppModule } from '@api/app.module';
import { PostsRemovalController } from '@api/collections/posts/controllers/operations/posts-removal.controller';
import { PostsModule } from '@api/collections/posts/posts.module';
import { NestFactory } from '@nestjs/core';

describe('PostsModule', () => {
  // Preview mode resolves every constructor dependency without instantiating.
  it('gives its controllers everything they need', async () => {
    const app = await NestFactory.createApplicationContext(AppModule, {
      abortOnError: false,
      logger: false,
      preview: true,
    });

    try {
      expect(() =>
        app.select(PostsModule).get(PostsRemovalController),
      ).not.toThrow();
    } finally {
      await app.close();
    }
  }, 60_000);
});
