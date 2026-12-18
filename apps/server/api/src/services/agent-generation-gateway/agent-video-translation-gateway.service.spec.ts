import { VideosTranslateController } from '@api/collections/videos/controllers/transformations/translate/videos-translate.controller';
import { CREDITS_KEY } from '@api/helpers/decorators/credits/credits.decorator';
import { ROLES_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import type {
  AgentEndpoint,
  AgentEndpointInvocation,
} from '@api/services/agent-generation-gateway/agent-endpoint.interface';
import { AgentVideoTranslationGatewayService } from '@api/services/agent-generation-gateway/agent-video-translation-gateway.service';
import { testId } from '@helpers/testing/test-id.helper';
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';

const principal = { organizationId: testId('org'), userId: testId('user') };

describe('AgentVideoTranslationGatewayService', () => {
  const handler = VideosTranslateController.prototype.translateVideo;

  async function capture() {
    const invoked: {
      descriptor: AgentEndpoint<object, unknown>;
      invocation: AgentEndpointInvocation;
    }[] = [];
    const translated: unknown[] = [];
    const gateway = new AgentVideoTranslationGatewayService(
      {
        invoke: async (
          descriptor: AgentEndpoint<object, unknown>,
          invocation: AgentEndpointInvocation,
        ) => {
          invoked.push({ descriptor, invocation });
          return {};
        },
      } as never,
      {
        translateVideo: async (...args: unknown[]) => {
          translated.push(args);
          return {
            unconfirmedIds: ['dubbed-1'],
            videos: [{ id: 'dubbed-1', language: 'de' }],
          };
        },
      } as never,
    );
    await gateway.translateVideo({
      body: { languages: ['de'] },
      principal,
      resourceId: 'video-1',
    });
    return { ...invoked[0], translated };
  }

  it("mirrors the controller's guards, roles, credits and DTO", async () => {
    const { descriptor } = await capture();
    const guards: unknown[] = [
      ...(Reflect.getMetadata(GUARDS_METADATA, VideosTranslateController) ??
        []),
      ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? []),
    ];
    const paramTypes: unknown[] = Reflect.getMetadata(
      'design:paramtypes',
      VideosTranslateController.prototype,
      'translateVideo',
    );
    expect(descriptor.dto).toBe(paramTypes[3]);
    expect(descriptor.creditsConfig).toEqual(
      Reflect.getMetadata(CREDITS_KEY, handler),
    );
    expect(descriptor.hasCreditsInterceptor).toBe(
      (Reflect.getMetadata(INTERCEPTORS_METADATA, handler) ?? []).includes(
        CreditsInterceptor,
      ),
    );
    expect(descriptor.hasRolesGuard).toBe(guards.includes(RolesGuard));
    expect(descriptor.requiredRoles).toEqual(
      Reflect.getMetadata(ROLES_KEY, handler),
    );
    expect(descriptor.isSubscriptionCheckSkipped).toBe(
      !guards.includes(SubscriptionGuard),
    );
  });

  it('reports the route the controller mounts', async () => {
    const { descriptor } = await capture();
    const methodPath = Reflect.getMetadata(PATH_METADATA, handler).replace(
      ':videoId',
      'video-1',
    );
    expect(descriptor.originalUrl).toBe(
      `/v1/${Reflect.getMetadata(PATH_METADATA, VideosTranslateController)}/${methodPath}`,
    );
    expect(descriptor.params).toEqual({ videoId: 'video-1' });
  });

  it('translates as the authenticated principal and returns the language of each video', async () => {
    const { descriptor, translated } = await capture();
    const user = {
      id: principal.userId,
      organizationId: principal.organizationId,
    };

    const response = await descriptor.handle({
      dto: { languages: ['de'] },
      request: { originalUrl: '/v1/videos/video-1/translate', query: {} },
      user,
    } as never);

    expect(translated).toEqual([[user, 'video-1', { languages: ['de'] }]]);
    expect(response).toMatchObject({
      data: [{ attributes: { language: 'de' }, id: 'dubbed-1' }],
      unconfirmedIds: ['dubbed-1'],
    });
  });
});
