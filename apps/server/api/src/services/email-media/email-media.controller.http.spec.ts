import { EmailMediaController } from '@api/services/email-media/email-media.controller';
import {
  EMAIL_MEDIA_ROUTE_PREFIX,
  EmailMediaUrlService,
} from '@api/services/email-media/email-media-url.service';
import { RateLimitGuard } from '@api/shared/guards/rate-limit/rate-limit.guard';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const renderPreview = vi.fn();

/**
 * Mounts the controller under the API's real global prefix and requests the
 * path an email carries. The link and the route drifted apart once (the link
 * omitted the prefix, so every image in every email was a 404); this holds them
 * together.
 */
describe('email media route', () => {
  let app: INestApplication;
  const token = 'claim.signature';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [EmailMediaController],
      providers: [
        { provide: EmailMediaUrlService, useValue: { renderPreview } },
      ],
    })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix(EMAIL_MEDIA_ROUTE_PREFIX);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves the resized still at the path the email links to', async () => {
    renderPreview.mockResolvedValue({
      preview: { body: Buffer.from('jpeg-bytes'), contentType: 'image/jpeg' },
      sourceUrl: 'https://cdn.genfeed.ai/original',
    });

    const response = await request(app.getHttpServer()).get(
      `/${EMAIL_MEDIA_ROUTE_PREFIX}/email-media/${token}`,
    );

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('image/jpeg');
    expect(response.headers['cache-control']).toBe('private, max-age=86400');
    expect(response.headers['cross-origin-resource-policy']).toBe(
      'cross-origin',
    );
    expect(renderPreview).toHaveBeenCalledWith(token);
  });

  it('is not served without the prefix', async () => {
    const response = await request(app.getHttpServer()).get(
      `/email-media/${token}`,
    );

    expect(response.status).toBe(404);
  });

  it('sends the reader to the signed original when it cannot resize', async () => {
    renderPreview.mockResolvedValue({
      preview: null,
      sourceUrl: 'https://cdn.genfeed.ai/original?Signature=fresh',
    });

    const response = await request(app.getHttpServer())
      .get(`/${EMAIL_MEDIA_ROUTE_PREFIX}/email-media/${token}`)
      .redirects(0);

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(
      'https://cdn.genfeed.ai/original?Signature=fresh',
    );
    expect(response.headers['cache-control']).toBe('private, max-age=300');
  });
});
