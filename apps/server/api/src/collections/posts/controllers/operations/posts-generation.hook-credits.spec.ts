import {
  createGenerationBillingWorld,
  type GenerationBillingWorld,
} from '@api/collections/credits/services/generation-billing.world.testing';
import type { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { PostsGenerationController } from '@api/collections/posts/controllers/operations/posts-generation.controller';
import { HookPlatform } from '@api/collections/posts/dto/generate-hooks.dto';
import {
  BRAND,
  createPostGenerationWorld,
  MEMBER,
  ORG,
  type PostGenerationWorld,
} from '@api/collections/posts/services/__tests__/post-generation.world.testing';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import type { ByokService } from '@api/services/byok/byok.service';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { CreditReservationStatus } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom } from 'rxjs';

vi.unmock('@genfeedai/prisma');

/** A dependency this route does not reach. */
const unused = <Service>(): Service => ({}) as unknown as Service;

describe('POST /posts/hook-generations and the wallet', () => {
  let credits: GenerationBillingWorld;
  let posts: PostGenerationWorld;

  beforeEach(() => {
    credits = createGenerationBillingWorld();
    posts = createPostGenerationWorld();
  });

  /** One request through the guard, the interceptor and the route, as Nest runs it. */
  const request = async () => {
    const logger = createMockLogger();
    const controller = new PostsGenerationController(
      logger,
      unused(),
      posts.service,
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
    );
    const dto = { platform: HookPlatform.TWITTER, topic: 'Remote work' };
    const user = {
      brandId: BRAND,
      id: MEMBER,
      organizationId: ORG,
      userId: MEMBER,
    };
    const httpRequest = { body: dto, params: {}, user };
    const context = {
      getClass: () => PostsGenerationController,
      getHandler: () =>
        PostsGenerationController.prototype.generateHookVariations,
      switchToHttp: () => ({ getRequest: () => httpRequest }),
    } as unknown as ExecutionContext;
    const guard = new CreditsGuard(
      runtimeSettingsMock(asConfigService({ get: () => undefined })),
      new Reflector(),
      credits.service,
      unused<ModelsService>(),
      { resolveApiKey: async () => undefined } as unknown as ByokService,
      logger,
      unused<ModelCreditQuoteService>(),
    );
    const interceptor = new CreditsInterceptor(
      credits.queue,
      credits.service,
      logger,
      credits.quoteGroups,
    );

    await guard.canActivate(context);
    const heldWhileWriting = credits.wallet.heldAmount;
    type RouteArguments = Parameters<
      PostsGenerationController['generateHookVariations']
    >;
    const answer = await lastValueFrom(
      interceptor.intercept(context, {
        handle: () =>
          from(
            controller.generateHookVariations(
              ...([user, dto, httpRequest] as unknown as RouteArguments),
            ),
          ),
      }),
    ).catch((error: unknown) => error);
    return { answer, heldWhileWriting };
  };

  it('charges one credit for hooks', async () => {
    posts.answer('["Hook one", "Hook two"]');

    const { answer, heldWhileWriting } = await request();

    expect(answer).toMatchObject({ hooks: ['Hook one', 'Hook two'] });
    expect(heldWhileWriting).toBe(1);
    expect(credits.jobs).toMatchObject([
      {
        amount: 1,
        organizationId: ORG,
        reservationId: credits.rows('creditReservation')[0].id,
        type: 'deduct-credits',
      },
    ]);
  });

  it('charges nothing and gives the hold back when there are no hooks', async () => {
    posts.answer('[]');

    const { answer, heldWhileWriting } = await request();

    expect(answer).toMatchObject({ status: 503 });
    expect(heldWhileWriting).toBe(1);
    expect(credits.jobs).toEqual([]);
    expect(credits.rows('creditReservation')).toMatchObject([
      { amount: 1, status: CreditReservationStatus.RELEASED },
    ]);
    expect(credits.wallet).toMatchObject({ balance: 100, heldAmount: 0 });
  });
});
