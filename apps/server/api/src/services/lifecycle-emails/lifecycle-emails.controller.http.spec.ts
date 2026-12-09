import { createLegacyUnsubscribeLinkRewrite } from '@api/common/middleware/legacy-unsubscribe-link.middleware';
import { LifecycleEmailDeliveryService } from '@api/services/lifecycle-emails/lifecycle-email-delivery.service';
import { LifecycleEmailsController } from '@api/services/lifecycle-emails/lifecycle-emails.controller';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

describe('lifecycle email unsubscribe link over HTTP', () => {
  let app: INestApplication;
  const unsubscribe = vi.fn(async (token: string) => token === 'valid-token');

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [LifecycleEmailsController],
      providers: [
        { provide: LifecycleEmailDeliveryService, useValue: { unsubscribe } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    app.use(createLegacyUnsubscribeLinkRewrite('v1'));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('unsubscribes at the URL emails carry, without the /v1 prefix', async () => {
    const response = await request(app.getHttpServer()).get(
      '/lifecycle-emails/unsubscribe?token=valid-token',
    );

    expect(response.status).toBe(200);
    expect(response.text).toContain('Unsubscribed');
    expect(unsubscribe).toHaveBeenCalledWith('valid-token');
  });

  it('shows the expired page for an unknown token', async () => {
    const response = await request(app.getHttpServer()).get(
      '/lifecycle-emails/unsubscribe?token=unknown',
    );

    expect(response.status).toBe(200);
    expect(response.text).toContain('Unsubscribe link expired');
  });
});
