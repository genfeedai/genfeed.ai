vi.hoisted(() => {
  vi.stubEnv('NODE_ENV', 'test');
  process.env.PORT ??= '3010';
  process.env.DATABASE_URL ??= 'postgresql://user:pass@localhost:5432/genfeed';
  process.env.REDIS_URL ??= 'redis://localhost:6379';
  process.env.SENTRY_ENVIRONMENT ??= 'test';
  process.env.SENTRY_DSN ??= 'https://test@sentry.io/test';
});

import { AppModule } from '@api/app.module';
import { WorkflowVideoDispatchService } from '@api/collections/workflows/services/workflow-video-dispatch.service';
import { WorkflowsModule } from '@api/collections/workflows/workflows.module';
import { NestFactory } from '@nestjs/core';
import { expect, it, vi } from 'vitest';

it('starts the API with the shared video route inside the workflow module', async () => {
  const app = await NestFactory.createApplicationContext(AppModule, {
    abortOnError: false,
    logger: false,
    preview: true,
  });
  try {
    expect(
      app
        .select(WorkflowsModule)
        .get(WorkflowVideoDispatchService, { strict: true }),
    ).toBeDefined();
  } finally {
    await app.close();
  }
}, 60_000);
