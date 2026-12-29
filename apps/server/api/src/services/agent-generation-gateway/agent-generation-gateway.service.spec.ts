import { ArticlesOperationsController } from '@api/collections/articles/controllers/operations/articles-operations.controller';
import { ArticleGenerationActivityService } from '@api/collections/articles/services/article-generation-activity.service';
import { ImagesOperationsController } from '@api/collections/images/controllers/operations/images-operations.controller';
import { ImagesReframeController } from '@api/collections/images/controllers/transformations/images-reframe.controller';
import { ImagesUpscaleController } from '@api/collections/images/controllers/transformations/images-upscale.controller';
import { MusicsOperationsController } from '@api/collections/musics/controllers/musics-operations.controller';
import { AvatarVideoController } from '@api/collections/videos/controllers/avatar-video.controller';
import { VideosController } from '@api/collections/videos/controllers/videos.controller';
import { VoicesOperationsController } from '@api/collections/voices/controllers/voices-operations.controller';
import {
  ORGANIZATION_MODULE_KEY,
  type OrganizationModuleEndpointPolicy,
} from '@api/common/organization-modules/organization-module.decorator';
import {
  CREDITS_DEFER_MODEL_RESOLUTION_KEY,
  CREDITS_KEY,
} from '@api/helpers/decorators/credits/credits.decorator';
import { ROLES_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import {
  ModelsGuard,
  ValidateModel,
} from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import type { AgentEndpoint } from '@api/services/agent-generation-gateway/agent-endpoint.interface';
import { AgentEndpointInvoker } from '@api/services/agent-generation-gateway/agent-endpoint-invoker.service';
import { AgentGenerationGatewayService } from '@api/services/agent-generation-gateway/agent-generation-gateway.service';
import type { AgentGenerationResourceInput } from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import { RATE_LIMIT_KEY } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { ActivityKey, type MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { Type } from '@nestjs/common';
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
  PARAMTYPES_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/internal';
import { Reflector } from '@nestjs/core';

/**
 * Enforces the invariant stated on `AgentGenerationGatewayService` itself:
 * every descriptor mirrors one controller method's decorators one-for-one.
 * Reads both sides through the same `Reflect`/`Reflector` calls Nest's router
 * uses at boot (`ContextUtils.reflectCallbackMetadata`,
 * `ContextUtils.reflectCallbackParamtypes`, `ModelsGuard.canActivate`), so a
 * descriptor and its controller can drift only if the reflection itself lies.
 */

type ControllerClass = Type<object>;

interface RouteFixture {
  bodyParamIndex: number;
  controller: ControllerClass;
  methodName: string;
}

const GLOBAL_PREFIX = 'v1';

/** Every route `AgentGenerationGatewayService`'s doc comments claim to mirror, in the same order the service declares its methods. */
const ROUTES: Record<string, RouteFixture> = {
  generateArticle: {
    bodyParamIndex: 1,
    controller: ArticlesOperationsController,
    methodName: 'generateArticles',
  },
  generateAvatarVideo: {
    bodyParamIndex: 2,
    controller: AvatarVideoController,
    methodName: 'createAvatarVideo',
  },
  generateImage: {
    bodyParamIndex: 1,
    controller: ImagesOperationsController,
    methodName: 'create',
  },
  editImage: {
    bodyParamIndex: 2,
    controller: ImagesOperationsController,
    methodName: 'edit',
  },
  generateMusic: {
    bodyParamIndex: 2,
    controller: MusicsOperationsController,
    methodName: 'create',
  },
  generateVideo: {
    bodyParamIndex: 1,
    controller: VideosController,
    methodName: 'create',
  },
  generateVoice: {
    bodyParamIndex: 2,
    controller: VoicesOperationsController,
    methodName: 'generate',
  },
  reframeImage: {
    bodyParamIndex: 3,
    controller: ImagesReframeController,
    methodName: 'reframeImage',
  },
  upscaleImage: {
    bodyParamIndex: 3,
    controller: ImagesUpscaleController,
    methodName: 'upscaleImage',
  },
};

const ROUTE_ENTRIES = Object.entries(ROUTES);

const ORGANIZATION_ID = testId('org');
const USER_ID = testId('user');

function getHandler(
  controller: ControllerClass,
  methodName: string,
): (...args: unknown[]) => unknown {
  const handler = (controller.prototype as Record<string, unknown>)[methodName];
  if (typeof handler !== 'function') {
    throw new Error(`${controller.name}.${methodName} is not a method`);
  }
  return handler as (...args: unknown[]) => unknown;
}

function getClassGuards(controller: ControllerClass): unknown[] {
  return Reflect.getMetadata(GUARDS_METADATA, controller) ?? [];
}

function getClassInterceptors(controller: ControllerClass): unknown[] {
  return Reflect.getMetadata(INTERCEPTORS_METADATA, controller) ?? [];
}

function getMethodInterceptors(
  handler: (...args: unknown[]) => unknown,
): unknown[] {
  return Reflect.getMetadata(INTERCEPTORS_METADATA, handler) ?? [];
}

/**
 * Resolves the `@Body()` DTO class the same way Nest's router does: find the
 * route-args entry whose paramtype is `BODY`, then read that parameter index
 * out of `design:paramtypes`. `ROUTE_ARGS_METADATA` is stored on the class
 * (mirrors `ContextUtils.reflectCallbackMetadata`); `design:paramtypes` is
 * stored on the prototype (mirrors `ContextUtils.reflectCallbackParamtypes`).
 */
function resolveBodyDto(
  controller: ControllerClass,
  methodName: string,
): { bodyIndex: number; dto: unknown } {
  const routeArgs: Record<string, { index: number }> =
    Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, methodName) ?? {};
  const bodyKey = Object.keys(routeArgs).find((key) =>
    key.startsWith(`${RouteParamtypes.BODY}:`),
  );
  if (!bodyKey) {
    throw new Error(
      `${controller.name}.${methodName} has no @Body() parameter`,
    );
  }
  const bodyIndex = routeArgs[bodyKey].index;

  const paramTypes: unknown[] =
    Reflect.getMetadata(
      PARAMTYPES_METADATA,
      controller.prototype,
      methodName,
    ) ?? [];

  return { bodyIndex, dto: paramTypes[bodyIndex] };
}

function normalizeRoles(
  roles: (string | MemberRole)[] | undefined,
): (string | MemberRole)[] {
  return roles ?? [];
}

function joinPath(...segments: string[]): string {
  const cleaned = segments
    .map((segment) => segment.replace(/^\/+|\/+$/g, ''))
    .filter((segment) => segment.length > 0);
  return `/${cleaned.join('/')}`;
}

/**
 * Builds the route pattern Nest itself would register for a controller
 * method from `@Controller(prefix)` + `@Post(path)` `PATH_METADATA`, with the
 * global `v1` prefix `main.ts` applies. This is derived from the decorators,
 * not from the descriptor under test, so a typo'd `originalUrl` has nothing
 * real to match against.
 */
function controllerRoutePattern(
  controller: ControllerClass,
  methodName: string,
): RegExp {
  const controllerPath: string =
    Reflect.getMetadata(PATH_METADATA, controller) ?? '';
  const handler = getHandler(controller, methodName);
  const methodPath: string = Reflect.getMetadata(PATH_METADATA, handler) ?? '';
  const pattern = joinPath(GLOBAL_PREFIX, controllerPath, methodPath).replace(
    /:[^/]+/g,
    '[^/]+',
  );
  return new RegExp(`^${pattern}$`);
}

describe('AgentGenerationGatewayService article model override', () => {
  it('rejects an image-reading model for article generation', async () => {
    const endpoints: AgentEndpoint<object, unknown>[] = [];
    const service = new AgentGenerationGatewayService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        invoke: (endpoint: AgentEndpoint<object, unknown>) => {
          endpoints.push(endpoint);
          return Promise.resolve({});
        },
      } as unknown as AgentEndpointInvoker,
      {
        findOne: vi.fn().mockResolvedValue({
          capabilities: ['brand-ocr'],
          category: 'text',
          key: 'fal-ai/florence-2-large',
        }),
      } as never,
      {} as never,
      generationKindsWithOff(),
      {} as never,
      {} as never,
      {} as never,
    );
    const principal = { organizationId: ORGANIZATION_ID, userId: USER_ID };
    await service.generateArticle({ body: {}, principal });

    await expect(
      endpoints[0].handle({
        user: principal,
        dto: { model: 'fal-ai/florence-2-large', prompt: 'Write' },
        request: {},
      } as never),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('AgentGenerationGatewayService article activity', () => {
  const principal = {
    brandId: testId('brand'),
    id: USER_ID,
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
  };

  /** Runs the article handler over a stored activity that can stop accepting writes. */
  async function runArticle(options: {
    articles: { id: string }[];
    isRecordBroken?: boolean;
  }) {
    const entry: Record<string, unknown> = { id: 'activity-1' };
    let entries = 0;
    const endpoints: AgentEndpoint<object, unknown>[] = [];
    const gateway = new AgentGenerationGatewayService(
      new ArticleGenerationActivityService(
        {
          record: async (input: object) => {
            entries += 1;
            if (entries > 1 && options.isRecordBroken)
              throw new Error('database is away');
            return entries === 1 ? Object.assign(entry, input) : input;
          },
          update: async (_ref: unknown, input: object) =>
            Object.assign(entry, input),
        } as never,
        createMockLogger(),
        { publishBackgroundTaskUpdate: async () => undefined } as never,
      ),
      {
        generateArticles: async () => ({
          articles: options.articles,
          billedCredits: 7,
        }),
      } as never,
      { admitGeneration: async () => undefined } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        invoke: (endpoint: AgentEndpoint<object, unknown>) => {
          endpoints.push(endpoint);
          return Promise.resolve({});
        },
      } as unknown as AgentEndpointInvoker,
      {} as never,
      {} as never,
      generationKindsWithOff(),
      {} as never,
      {} as never,
      {} as never,
    );
    await gateway.generateArticle({ body: {}, principal });
    const request = {
      creditsConfig: { amount: 0, deferred: true },
      originalUrl: '/v1/articles/generations',
      query: {},
    };
    const response = await endpoints[0].handle({
      dto: { count: 2, prompt: 'Write' },
      request,
      user: principal,
    } as never);
    return { entry, request, response };
  }

  it('returns and charges saved articles when recording the second one fails', async () => {
    const { entry, request, response } = await runArticle({
      articles: [{ id: 'article-1' }, { id: 'article-2' }],
      isRecordBroken: true,
    });

    expect(response).toMatchObject({
      data: [{ id: 'article-1' }, { id: 'article-2' }],
    });
    expect(request.creditsConfig).toMatchObject({ amount: 7, deferred: false });
    expect(entry).toMatchObject({
      entityId: 'article-1',
      key: ActivityKey.ARTICLE_GENERATED,
    });
  });
});

describe('AgentGenerationGatewayService decorator parity', () => {
  let service: AgentGenerationGatewayService;
  let invoke: ReturnType<typeof vi.fn>;
  let capturedInOrder: AgentEndpoint<object, unknown>[];

  const generateImage = vi.fn();
  const findImage = vi.fn();
  beforeEach(() => {
    capturedInOrder = [];
    invoke = vi.fn((endpoint: AgentEndpoint<object, unknown>) => {
      capturedInOrder.push(endpoint);
      return Promise.resolve({});
    });

    service = new AgentGenerationGatewayService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { generateImage, findDispatchedImage: findImage } as never,
      {} as never,
      {} as never,
      { invoke } as unknown as AgentEndpointInvoker,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it('requires the confirmed image to exist in the Library under this dispatch and brand', async () => {
    const principal = {
      userId: USER_ID,
      organizationId: ORGANIZATION_ID,
      brandId: testId('brand'),
    };
    const dto = {
      sourceActionId: 'mutation-approval:fixture',
      brandId: principal.brandId,
    };
    await service.generateImage({ principal, body: dto });
    generateImage.mockResolvedValue({
      data: {
        id: 'claimed-id',
        attributes: { url: 'https://illustrative.invalid/image' },
      },
    });
    findImage.mockResolvedValue(null);
    await expect(
      capturedInOrder[0].handle({ user: principal, dto, request: {} } as never),
    ).rejects.toThrow('no matching Library asset');
    expect(findImage).toHaveBeenCalledWith({
      id: 'claimed-id',
      brandId: principal.brandId,
      organizationId: ORGANIZATION_ID,
      sourceActionId: dto.sourceActionId,
    });
    findImage.mockResolvedValue({
      id: 'claimed-id',
      status: 'GENERATED',
      s3Key: 'images/persisted.png',
    });
    const persisted = await capturedInOrder[0].handle({
      user: principal,
      dto,
      request: {},
    } as never);
    expect(persisted).toMatchObject({
      data: { id: 'claimed-id', attributes: { s3Key: 'images/persisted.png' } },
    });
    expect(JSON.stringify(persisted)).not.toContain('illustrative.invalid');
  });

  /** Calls all 9 gateway methods in the exact order `ROUTES` declares them. */
  async function runAllRoutes(): Promise<
    Map<string, AgentEndpoint<object, unknown>>
  > {
    const principal = { organizationId: ORGANIZATION_ID, userId: USER_ID };
    const resourceInput: AgentGenerationResourceInput = {
      body: {},
      principal,
      resourceId: testId('image'),
    };

    await service.generateArticle({ body: {}, principal });
    await service.generateAvatarVideo({ body: {}, principal });
    await service.generateImage({ body: {}, principal });
    await service.editImage(resourceInput);
    await service.generateMusic({ body: {}, principal });
    await service.generateVideo({ body: {}, principal });
    await service.generateVoice({ body: {}, principal });
    await service.reframeImage(resourceInput);
    await service.upscaleImage(resourceInput);

    return new Map(
      ROUTE_ENTRIES.map(([gatewayMethod], index) => [
        gatewayMethod,
        capturedInOrder[index],
      ]),
    );
  }

  it('captures a descriptor for all 9 gateway methods', async () => {
    const captured = await runAllRoutes();
    expect(invoke).toHaveBeenCalledTimes(ROUTE_ENTRIES.length);
    for (const [gatewayMethod] of ROUTE_ENTRIES) {
      expect(captured.get(gatewayMethod)).toBeDefined();
    }
  });

  describe.each(ROUTE_ENTRIES)(
    '%s',
    (gatewayMethod, { controller, methodName, bodyParamIndex }) => {
      let descriptor: AgentEndpoint<object, unknown>;
      let handler: (...args: unknown[]) => unknown;

      beforeEach(async () => {
        const captured = await runAllRoutes();
        const found = captured.get(gatewayMethod);
        if (!found) {
          throw new Error(`No descriptor captured for ${gatewayMethod}`);
        }
        descriptor = found;
        handler = getHandler(controller, methodName);
      });

      it(`mirrors ${controller.name}.${methodName}'s @Credits config`, () => {
        const controllerCredits = Reflect.getMetadata(CREDITS_KEY, handler);
        expect(descriptor.creditsConfig).toEqual(controllerCredits);
      });

      it('carries the same server-owned module policy as HTTP', () => {
        const policy =
          new Reflector().getAllAndOverride<OrganizationModuleEndpointPolicy>(
            ORGANIZATION_MODULE_KEY,
            [handler, controller],
          );
        expect(policy?.moduleId).toBe('playground');
        expect(descriptor.organizationModule.moduleId).toBe(policy?.moduleId);
        expect(descriptor.organizationModule.operation).toBe(policy?.operation);
      });

      it('keeps credit-only subscription admission identical to HTTP', () => {
        const guards: unknown[] = [
          ...getClassGuards(controller),
          ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? []),
        ];
        expect(descriptor.isSubscriptionCheckSkipped).toBe(
          !guards.includes(SubscriptionGuard),
        );
        expect(guards).not.toContain(SubscriptionGuard);
      });

      it('applies CreditsInterceptor iff the controller does', () => {
        const hasInterceptor = [
          ...getClassInterceptors(controller),
          ...getMethodInterceptors(handler),
        ].includes(CreditsInterceptor);
        expect(descriptor.hasCreditsInterceptor).toBe(hasInterceptor);
      });

      it('applies RolesGuard on the class iff the controller does', () => {
        const hasRolesGuard = getClassGuards(controller).includes(RolesGuard);
        expect(descriptor.hasRolesGuard).toBe(hasRolesGuard);
      });

      it('requires the same roles the handler declares', () => {
        const controllerRoles = Reflect.getMetadata(ROLES_KEY, handler);
        expect(normalizeRoles(descriptor.requiredRoles)).toEqual(
          normalizeRoles(controllerRoles),
        );
      });

      it('validates the body against the same DTO class the controller binds', () => {
        const { bodyIndex, dto } = resolveBodyDto(controller, methodName);
        expect(bodyIndex).toBe(bodyParamIndex);
        expect(descriptor.dto).toBe(dto);
      });

      it('defers credits until model resolution iff the controller does', () => {
        const controllerDefers =
          Reflect.getMetadata(CREDITS_DEFER_MODEL_RESOLUTION_KEY, handler) ===
          true;
        expect(descriptor.shouldDeferCreditsUntilModelResolution === true).toBe(
          controllerDefers,
        );
      });

      it('validates the same model category the controller does', () => {
        const controllerValidation = new Reflector().get(
          ValidateModel,
          handler,
        );
        expect(descriptor.modelValidation).toEqual(controllerValidation);
      });
    },
  );

  // Parity alone stays green if both routes stop deferring, and a music request
  // without a model is then refused before its model is known.
  it.each(['generateImage', 'generateMusic', 'generateVideo'])(
    '%s lets a request without a model reach model resolution',
    async (gatewayMethod) => {
      const captured = await runAllRoutes();
      expect(
        captured.get(gatewayMethod)?.shouldDeferCreditsUntilModelResolution,
      ).toBe(true);
    },
  );

  it('hands avatar generation the request while service admission owns its credit hold', async () => {
    const generateAvatarVideo = vi.fn().mockResolvedValue({
      externalId: 'heygen-1',
      ingredientId: 'ingredient-1',
      status: 'processing',
    });
    const gateway = new AgentGenerationGatewayService(
      {} as never,
      {} as never,
      {} as never,
      { generateAvatarVideo } as never,
      {} as never,
      {} as never,
      {} as never,
      { invoke } as unknown as AgentEndpointInvoker,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { findOne: vi.fn().mockResolvedValue({ id: 'ingredient-1' }) } as never,
      {} as never,
    );
    await gateway.generateAvatarVideo({
      body: {},
      principal: { organizationId: ORGANIZATION_ID, userId: USER_ID },
    });
    const descriptor = capturedInOrder[0];
    const user = {
      id: USER_ID,
      organizationId: ORGANIZATION_ID,
      userId: USER_ID,
    };

    const request = { creditsConfig: { amount: 1, reservationId: 'pool-1' } };

    const dto = {
      photoIngredientId: 'portrait',
      audioIngredientId: 'audio',
      motion: { expressiveness: 'less' },
      model: 'heygen/heygen-avatar-6-turbo',
      useIdentity: true,
    };
    await descriptor.handle({ dto, request, user } as never);

    expect(generateAvatarVideo.mock.calls[0][0]).toMatchObject({
      ...dto,
      text: '',
    });
    expect(descriptor.creditsConfig).toBeUndefined();
    expect(descriptor.hasCreditsInterceptor).toBeFalsy();
    expect(generateAvatarVideo.mock.calls.map(([, ctx]) => ctx)).toEqual([
      expect.objectContaining({ request }),
    ]);
  });

  it('never reserves credits on a descriptor with no settlement path', async () => {
    const captured = await runAllRoutes();
    for (const [gatewayMethod, descriptor] of captured) {
      expect(
        Boolean(descriptor.creditsConfig) && !descriptor.hasCreditsInterceptor,
        `${gatewayMethod} reserves credits but has no interceptor to settle or release them`,
      ).toBe(false);
    }
  });

  // Any key or app that may create media calls these routes directly, so they
  // hold the balance and refuse unpriced or disabled models like the tools do.
  it.each(['generateImage', 'generateVideo'])(
    '%s answers direct calls behind the credit, model and rate limit checks',
    (gatewayMethod) => {
      const { controller, methodName } = ROUTES[gatewayMethod];
      const handler = getHandler(controller, methodName);

      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
        CreditsGuard,
        ModelsGuard,
      ]);
      expect(getMethodInterceptors(handler)).toContain(CreditsInterceptor);
      expect(Reflect.getMetadata(RATE_LIMIT_KEY, handler)).toEqual({
        limit: 30,
        scope: 'organization',
        windowMs: 60 * 1000,
      });
    },
  );

  it('resolves every descriptor originalUrl to a real controller route', async () => {
    const captured = await runAllRoutes();
    for (const [gatewayMethod, { controller, methodName }] of ROUTE_ENTRIES) {
      const descriptor = captured.get(gatewayMethod);
      if (!descriptor) {
        throw new Error(`No descriptor captured for ${gatewayMethod}`);
      }
      const pattern = controllerRoutePattern(controller, methodName);
      expect(
        pattern.test(descriptor.originalUrl),
        `${gatewayMethod} originalUrl "${descriptor.originalUrl}" does not match ${controller.name}.${methodName}'s route ${pattern}`,
      ).toBe(true);
    }
  });
});
