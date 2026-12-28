import { InvitationsController } from '@api/collections/members/controllers/invitations.controller';
import { InvitationService } from '@api/collections/members/services/invitation.service';
import { createLegacyUnsubscribeLinkRewrite } from '@api/common/middleware/legacy-unsubscribe-link.middleware';
import { asConfigService } from '@libs/config/config.mock';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

const ACCEPTED_URL = 'https://app.test/login?invitation=accepted&org=org_1';

describe('invitation email link over HTTP', () => {
  let app: INestApplication;

  async function startApp({ rewriteLegacyLinks = false } = {}) {
    const configService = asConfigService({ apiUrl: 'https://api.test' });
    const service: InvitationService = Object.assign(
      Object.create(InvitationService.prototype),
      {
        acceptInvitation: async (token: string) => {
          expect(token).toBe('valid-token');
          return { redirectUrl: ACCEPTED_URL };
        },
        configService,
      },
    );
    const moduleRef = await Test.createTestingModule({
      controllers: [InvitationsController],
      providers: [{ provide: InvitationService, useValue: service }],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    if (rewriteLegacyLinks) {
      app.use(createLegacyUnsubscribeLinkRewrite('v1'));
    }
    await app.init();

    return new URL(service.buildAcceptUrl('valid-token'));
  }

  afterEach(async () => {
    await app.close();
  });

  it('accepts the invitation at the URL new emails carry', async () => {
    const link = await startApp();

    const response = await request(app.getHttpServer()).get(
      `${link.pathname}${link.search}`,
    );

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(ACCEPTED_URL);
  });

  it('accepts the invitation at the unprefixed URL sent emails carry', async () => {
    await startApp({ rewriteLegacyLinks: true });

    const response = await request(app.getHttpServer()).get(
      '/accept-invitation?token=valid-token',
    );

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(ACCEPTED_URL);
  });
});
