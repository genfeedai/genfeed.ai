import { VideosUpscaleController } from '@api/collections/videos/controllers/transformations/upscale/videos-upscale.controller';
import { CREDITS_KEY } from '@api/helpers/decorators/credits/credits.decorator';
import { ROLES_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import { ValidateModel } from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import type {
  AgentEndpoint,
  AgentEndpointInvocation,
} from '@api/services/agent-generation-gateway/agent-endpoint.interface';
import { AgentVideoUpscaleGatewayService } from '@api/services/agent-generation-gateway/agent-video-upscale-gateway.service';
import { testId } from '@helpers/testing/test-id.helper';
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';

const ORGANIZATION_ID = testId('org');
const USER_ID = testId('user');
const principal = { organizationId: ORGANIZATION_ID, userId: USER_ID };

interface Invoked {
  descriptor: AgentEndpoint<object, unknown>;
  invocation: AgentEndpointInvocation;
}

function createGateway() {
  const invoked: Invoked[] = [];
  const quoted: unknown[] = [];
  const upscaled: unknown[] = [];
  const invoker = {
    invoke: async (
      descriptor: AgentEndpoint<object, unknown>,
      invocation: AgentEndpointInvocation,
    ) => {
      invoked.push({ descriptor, invocation });
      return {};
    },
  };
  const quoteService = {
    quote: async (...args: unknown[]) => {
      quoted.push(args);
      return 54;
    },
  };
  const upscaleService = {
    resolveModel: async (requested?: string) =>
      requested ?? 'topazlabs/video-upscale',
    upscaleVideo: async (...args: unknown[]) => {
      upscaled.push(args);
      return { id: 'upscaled-1', type: 'video' };
    },
  };
  const gateway = new AgentVideoUpscaleGatewayService(
    invoker as never,
    quoteService as never,
    upscaleService as never,
  );
  return { gateway, invoked, quoted, upscaled };
}

describe('AgentVideoUpscaleGatewayService', () => {
  const handler = VideosUpscaleController.prototype.upscaleVideo;

  async function capture() {
    const { gateway, invoked, upscaled } = createGateway();
    await gateway.upscaleVideo({
      body: {
        model: 'topazlabs/video-upscale',
        outputs: 8,
        targetFps: 30,
        targetResolution: '1080p',
      },
      principal,
      resourceId: 'video-1',
    });
    return { ...invoked[0], upscaled };
  }

  it("mirrors the controller's @Credits config", async () => {
    const { descriptor } = await capture();
    expect(descriptor.creditsConfig).toEqual(
      Reflect.getMetadata(CREDITS_KEY, handler),
    );
    expect(descriptor.hasCreditsInterceptor).toBe(
      (Reflect.getMetadata(INTERCEPTORS_METADATA, handler) ?? []).includes(
        CreditsInterceptor,
      ),
    );
  });

  it('validates the body against the DTO and model category the controller binds', async () => {
    const { descriptor } = await capture();
    const paramTypes: unknown[] = Reflect.getMetadata(
      'design:paramtypes',
      VideosUpscaleController.prototype,
      'upscaleVideo',
    );
    expect(descriptor.dto).toBe(paramTypes[3]);
    expect(descriptor.modelValidation).toEqual(
      new Reflector().get(ValidateModel, handler),
    );
  });

  it('declares no roles and no subscription check, like the route', async () => {
    const { descriptor } = await capture();
    const guards: unknown[] = [
      ...(Reflect.getMetadata(GUARDS_METADATA, VideosUpscaleController) ?? []),
      ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? []),
    ];
    expect(guards).not.toContain(SubscriptionGuard);
    expect(descriptor.isSubscriptionCheckSkipped).toBe(true);
    expect(guards).not.toContain(RolesGuard);
    expect(descriptor.hasRolesGuard).toBe(false);
    expect(descriptor.requiredRoles).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toBeUndefined();
  });

  it('reports the route the controller mounts', async () => {
    const { descriptor } = await capture();
    const controllerPath = Reflect.getMetadata(
      PATH_METADATA,
      VideosUpscaleController,
    );
    const methodPath = Reflect.getMetadata(PATH_METADATA, handler).replace(
      ':videoId',
      'video-1',
    );
    expect(descriptor.originalUrl).toBe(`/v1/${controllerPath}/${methodPath}`);
    expect(descriptor.params).toEqual({ videoId: 'video-1' });
  });

  it('admits only the upscale options, so a stray outputs value cannot move the quote', async () => {
    const { invocation } = await capture();
    expect(invocation.body).toEqual({
      model: 'topazlabs/video-upscale',
      targetFps: 30,
      targetResolution: '1080p',
    });
  });

  it('upscales the named video as the authenticated principal through the shared service', async () => {
    const { descriptor, upscaled } = await capture();
    const user = { id: USER_ID, organizationId: ORGANIZATION_ID };
    const dto = { targetResolution: '1080p' };

    await descriptor.handle({ dto, request: {}, user } as never);

    expect(upscaled).toEqual([[{}, user, 'video-1', dto]]);
  });

  it('quotes with the default model and reports which model it priced', async () => {
    const { gateway, quoted } = createGateway();

    const quote = await gateway.quoteVideoUpscale({
      allowedBrandIds: ['brand-1'],
      organizationId: ORGANIZATION_ID,
      targetFps: 30,
      targetResolution: '1080p',
      videoId: 'video-1',
    });

    expect(quote).toEqual({ credits: 54, model: 'topazlabs/video-upscale' });
    expect(quoted).toEqual([
      [
        { allowedBrandIds: ['brand-1'], organizationId: ORGANIZATION_ID },
        'video-1',
        {
          model: 'topazlabs/video-upscale',
          targetFps: 30,
          targetResolution: '1080p',
        },
      ],
    ]);
  });
});
