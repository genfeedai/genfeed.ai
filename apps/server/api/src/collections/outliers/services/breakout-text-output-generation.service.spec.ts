import {
  BRAND,
  createCreditsWorld,
  MEMBER,
  NOW,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import type { BreakoutGenerationAdmission } from '@api/collections/outliers/services/breakout-generation-admission.util';
import type { BreakoutOutputQualityService } from '@api/collections/outliers/services/breakout-output-quality.service';
import type { BreakoutReviewHandoffService } from '@api/collections/outliers/services/breakout-review-handoff.service';
import {
  type BreakoutTextOutputGenerationRequest,
  BreakoutTextOutputGenerationService,
} from '@api/collections/outliers/services/breakout-text-output-generation.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import type { BrandedTextGenerationService } from '@api/services/branded-text-generation/branded-text-generation.service';
import type {
  BrandedTextGenerationOutcomeV1,
  BrandedTextGenerationRequestV1,
} from '@api/services/branded-text-generation/branded-text-generation.types';
import type { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ByokProvider,
  Platform,
  PostFormat,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { GENERATE_CONTENT_TEXT_CREDITS } from '@genfeedai/contracts/constants';

vi.unmock('@genfeedai/prisma');

/**
 * What the response state says about the output. Both checks read far more
 * state than this service does and have their own specs.
 */
const response = vi.hoisted(() => ({
  bindings: [] as unknown[],
  /** Set to the reason a draft cannot be linked to its output. */
  bindingHold: null as string | null,
  /** Set to refuse further generation for the response. */
  continuationRefusal: null as Error | null,
}));

vi.mock(
  '@api/collections/outliers/services/breakout-generation-admission.util',
  () => ({
    admitBreakoutGenerationContinuation: async () => {
      if (response.continuationRefusal) throw response.continuationRefusal;
    },
    runWithBreakoutGenerationAdmission: async <T>(
      _prisma: unknown,
      _admission: unknown,
      run: () => Promise<T>,
    ) => run(),
  }),
);
vi.mock(
  '@api/collections/outliers/services/breakout-output-recovery.util',
  () => ({
    bindBreakoutPostArtifact: async (_tx: unknown, binding: unknown) => {
      if (response.bindingHold)
        return { reason: response.bindingHold, status: 'held' };
      response.bindings.push(binding);
      return { status: 'bound' };
    },
  }),
);

const PRICE = GENERATE_CONTENT_TEXT_CREDITS;
const WORKLOAD = 'generation-a:caption';
/** Stands for the organization's own provider credential. */
const OWN_CREDENTIAL = 'org-owned';

type Outcome = BrandedTextGenerationOutcomeV1;

function createWorld({ thread = false } = {}) {
  const credits = createCreditsWorld();
  credits.seed('breakoutResponseOutput', {
    brandId: BRAND,
    credentialId: 'account-a',
    generationKey: 'generation-a',
    id: 'output-a',
    organizationId: ORG,
    responseId: 'response-a',
  });
  /** Set to take the actor's access away. */
  const actor = { revoked: null as Error | null };
  const admission: BreakoutGenerationAdmission = {
    actorUserId: MEMBER,
    componentKey: WORKLOAD,
    credentialId: 'account-a',
    outputId: 'output-a',
    reauthorize: async () => {
      if (actor.revoked) throw actor.revoked;
    },
    responseId: 'response-a',
    scope: {
      brandId: BRAND,
      format: thread ? 'thread' : 'text',
      organizationId: ORG,
      platform: Platform.TWITTER,
      strategyId: 'strategy-a',
      version: 1,
    },
    workflowExecutionId: 'execution-a',
  };
  const request: BreakoutTextOutputGenerationRequest = {
    acceptSegment: (text) => text.length <= 280,
    admission,
    input: {
      actorId: MEMBER,
      brandId: BRAND,
      candidateIndex: 0,
      contentType: thread ? 'thread' : 'post',
      destinationCredentialId: 'account-a',
      format: admission.scope.format,
      generationParameters: { maxTokens: 500, temperature: 0.8 },
      knowledgeSourceIds: [],
      knowledgeSpaceIds: [],
      mode: 'approved_brand',
      model: 'openai/gpt-4o-mini',
      organizationId: ORG,
      originalPrompt: 'Make a useful original follow-up',
      platform: Platform.TWITTER,
      provider: 'openrouter',
      requestKey: 'generation-a',
      schemaVersion: 1,
      surface: 'workflow',
      workflowExecutionId: 'execution-a',
    },
    label: 'Follow-up',
    privateLearning:
      null as unknown as BrandedTextGenerationRequestV1['privateLearning'],
  };

  /** The text model: what it writes, and what its receipt says of it. */
  const model = {
    blockedBy: '',
    receipt: {
      compliance: 'passed',
      execution: { providerAttemptRef: 'openrouter:actual-1' },
      state: 'ready',
    } as Outcome['receipt'],
    text: thread ? 'First segment\n\nSecond segment' : 'One useful follow-up',
  };
  /** The calls that reached the model, with the credential each one used. */
  const modelCalls: Array<{ credential: unknown; kind: string }> = [];
  const write =
    (kind: string) =>
    async (normal: BrandedTextGenerationRequestV1): Promise<Outcome> => {
      const credential = await normal.resolveApiKey(normal.input.model);
      await normal.admitDispatch?.();
      modelCalls.push({ credential, kind });
      if (!normal.acceptText(model.text)) throw new Error('channel_limit');
      const { postId } = await normal.persistText(model.text);
      const { receipt, blockedBy, text } = model;
      return blockedBy
        ? {
            hasNewDispatch: true,
            kind: 'stopped',
            postId,
            reasonCode: blockedBy,
            receipt,
          }
        : { hasNewDispatch: true, kind: 'completed', postId, receipt, text };
    };
  const generation = {
    generate: write('text'),
    generateThread: write('thread'),
  };
  const ownProvider = { isConnected: false };

  /** Set to fail the write of one draft, counting from 1. */
  const drafts = { failAt: 0 };
  let written = 0;
  const posts = {
    create: async (data: Row) => {
      written += 1;
      if (written === drafts.failAt) throw new Error('segment write failed');
      return credits.seed('post', { breakoutOutputId: null, ...data });
    },
  };
  /** Review hand-offs and quality runs, in order. */
  const followUps: unknown[][] = [];
  const service = new BreakoutTextOutputGenerationService(
    credits.prisma,
    generation as unknown as BrandedTextGenerationService,
    {
      resolveDispatch: async () =>
        ownProvider.isConnected
          ? { keys: { [ByokProvider.OPENROUTER]: OWN_CREDENTIAL } }
          : undefined,
    } as unknown as TextGenerationCreditsService,
    credits.service,
    posts as unknown as PostsService,
    {
      evaluate: async ({ postId }: { postId: string }) => {
        followUps.push(['quality', postId]);
      },
    } as unknown as BreakoutOutputQualityService,
    {
      queue: async (_admission: unknown, draft: unknown) => {
        followUps.push(['review', draft]);
      },
    } as unknown as BreakoutReviewHandoffService,
  );
  const reserve = () =>
    credits.service.reserveCredits({
      actorUserId: MEMBER,
      amount: PRICE,
      brandId: BRAND,
      description: 'Breakout response text generation',
      expiresAt: new Date(NOW.getTime() + 3_600_000),
      idempotencyKey: `generation:${WORKLOAD}`,
      organizationId: ORG,
      workloadId: WORKLOAD,
      workloadType: 'generation',
    });
  return {
    actor,
    credits,
    drafts,
    followUps,
    generate: () => service.generate(request),
    generation,
    model,
    modelCalls,
    ownProvider,
    posts: () => credits.rows('post'),
    request,
    reserve,
  };
}

const visible = (world: ReturnType<typeof createWorld>) =>
  world.posts().filter((post) => !post.isDeleted);

describe('BreakoutTextOutputGenerationService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    response.continuationRefusal = null;
    response.bindingHold = null;
    response.bindings.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("charges once and stores a draft of the actor's account, linked to its output", async () => {
    const world = createWorld();

    await expect(world.generate()).resolves.toMatchObject({
      kind: 'completed',
    });

    const [post] = world.posts();
    expect(world.posts()).toHaveLength(1);
    expect(post).toMatchObject({
      brandId: BRAND,
      credentialId: 'account-a',
      description: 'One useful follow-up',
      ingredients: [],
      organizationId: ORG,
      platform: Platform.TWITTER,
      targetExecutionState: TargetExecutionState.DRAFT,
      userId: MEMBER,
      workflowExecutionId: 'execution-a',
    });
    expect(response.bindings).toEqual([
      expect.objectContaining({
        outputId: 'output-a',
        postId: post?.id,
        responseId: 'response-a',
      }),
    ]);
    expect(world.credits.wallet).toMatchObject({
      balance: 100 - PRICE,
      heldAmount: 0,
    });
    expect(world.followUps).toEqual([['quality', post?.id]]);
  });

  it('charges nothing more when the same generation is asked again', async () => {
    const world = createWorld();
    await world.generate();

    await expect(world.generate()).rejects.toThrow('hold_not_dispatchable');

    expect(world.credits.wallet.balance).toBe(100 - PRICE);
    expect(world.modelCalls).toHaveLength(1);
  });

  it('settles the hold an earlier attempt left when its accepted call is replayed', async () => {
    const world = createWorld();
    await world.reserve();
    const { receipt } = world.model;
    world.generation.generate = async () => ({
      hasNewDispatch: false,
      kind: 'completed',
      postId: undefined as unknown as string,
      receipt,
      text: 'One useful follow-up',
    });

    await world.generate();

    expect(world.credits.wallet).toMatchObject({
      balance: 100 - PRICE,
      heldAmount: 0,
    });
  });

  it('does no new work while the same generation is in progress', async () => {
    const world = createWorld();
    world.generation.generate = async () => ({
      hasNewDispatch: false,
      kind: 'in_progress',
      receipt: { execution: null } as Outcome['receipt'],
    });

    await expect(world.generate()).resolves.toMatchObject({
      kind: 'in_progress',
    });

    expect(world.posts()).toEqual([]);
    expect(world.credits.wallet).toMatchObject({
      balance: 100,
      heldAmount: 0,
    });
  });

  it('starts no model call on a hold that was released', async () => {
    const world = createWorld();
    const hold = await world.reserve();
    await world.credits.service.releaseReservation({
      organizationId: ORG,
      reservationId: hold.id,
    });

    await expect(world.generate()).rejects.toThrow('hold_not_dispatchable');

    expect(world.modelCalls).toEqual([]);
    expect(world.posts()).toEqual([]);
    expect(world.credits.wallet.balance).toBe(100);
  });

  it("uses the organization's own provider account without holding or charging credits", async () => {
    const world = createWorld();
    world.ownProvider.isConnected = true;

    await world.generate();

    expect(world.modelCalls).toEqual([
      { credential: OWN_CREDENTIAL, kind: 'text' },
    ]);
    expect(world.credits.rows('creditReservation')).toEqual([]);
    expect(world.credits.wallet.balance).toBe(100);
  });

  it('refuses a response that may not continue, even on an own provider account', async () => {
    const world = createWorld();
    world.ownProvider.isConnected = true;
    response.continuationRefusal = new Error('growth stopped');

    await expect(world.generate()).rejects.toThrow('growth stopped');

    expect(world.modelCalls).toEqual([]);
  });

  describe('a request that does not match what was admitted', () => {
    it.each([
      ['another actor', { actorId: 'creator-is-not-the-actor' }],
      ['another organization', { organizationId: 'org-2' }],
      ['another brand', { brandId: 'brand-2' }],
      ['another account', { destinationCredentialId: 'account-b' }],
      ['another run', { workflowExecutionId: 'execution-b' }],
      ['another platform', { platform: Platform.LINKEDIN }],
      ['another generation', { requestKey: 'generation-b' }],
    ])('is refused for %s before any model call', async (_name, values) => {
      const world = createWorld();
      Object.assign(world.request.input, values);

      await expect(world.generate()).rejects.toThrow('request_scope_changed');

      expect(world.modelCalls).toEqual([]);
      expect(world.credits.wallet.balance).toBe(100);
    });

    it('is refused when the output now belongs to another generation', async () => {
      const world = createWorld();
      Object.assign(world.credits.rows('breakoutResponseOutput')[0] ?? {}, {
        generationKey: 'generation-b',
      });

      await expect(world.generate()).rejects.toThrow('generation_key_changed');

      expect(world.modelCalls).toEqual([]);
    });
  });

  it.each([
    ['is not ready', { state: 'needs_review' }],
    ['has unverified claims', { compliance: 'unverified' }],
  ])(
    'sends a draft whose receipt %s to review before scoring it',
    async (_name, verdict) => {
      const world = createWorld();
      Object.assign(world.model.receipt, verdict);

      await expect(world.generate()).resolves.toMatchObject({
        kind: 'completed',
      });

      const postId = world.posts()[0]?.id;
      expect(world.followUps).toEqual([
        ['review', { generationKey: 'generation-a', postId }],
        ['quality', postId],
      ]);
      expect(visible(world)).toHaveLength(1);
    },
  );

  it('keeps a brand-blocked draft linked without review or scoring', async () => {
    const world = createWorld();
    world.model.blockedBy = 'brand_validation_blocked';

    await expect(world.generate()).resolves.toMatchObject({
      kind: 'stopped',
      reasonCode: 'brand_validation_blocked',
    });

    expect(response.bindings).toHaveLength(1);
    expect(world.followUps).toEqual([]);
    expect(visible(world)).toHaveLength(1);
    expect(world.credits.wallet.balance).toBe(100 - PRICE);
  });

  it('discards a paid draft it cannot link, and reports why', async () => {
    const world = createWorld();
    response.bindingHold = 'receipt_invalid';

    await expect(world.generate()).resolves.toMatchObject({
      kind: 'stopped',
      postId: null,
      reasonCode: 'breakout_artifact_binding_held:receipt_invalid',
    });

    expect(visible(world)).toEqual([]);
    expect(world.followUps).toEqual([]);
    expect(world.credits.wallet.balance).toBe(100 - PRICE);
  });

  describe('a thread', () => {
    it('stores every segment in order under the first', async () => {
      const world = createWorld({ thread: true });

      await world.generate();

      const [root, reply] = world.posts();
      expect(world.modelCalls).toEqual([
        expect.objectContaining({ kind: 'thread' }),
      ]);
      expect(world.posts()).toHaveLength(2);
      expect(root).toMatchObject({
        description: 'First segment',
        format: PostFormat.THREAD,
        order: 0,
      });
      expect(reply).toMatchObject({
        description: 'Second segment',
        format: PostFormat.THREAD,
        order: 1,
        parentId: root?.id,
      });
    });

    it('discards the segments already written when a later one fails', async () => {
      const world = createWorld({ thread: true });
      world.drafts.failAt = 2;

      await expect(world.generate()).rejects.toThrow('segment write failed');

      expect(world.posts()).toHaveLength(1);
      expect(visible(world)).toEqual([]);
      expect(world.followUps).toEqual([]);
    });

    it.each([
      ['a single segment', 'Only one'],
      ['ten segments', Array(10).fill('Part').join('\n\n')],
      ['a segment over the channel limit', `Fine\n\n${'x'.repeat(281)}`],
    ])('stores nothing for %s', async (_name, text) => {
      const world = createWorld({ thread: true });
      world.model.text = text;

      await expect(world.generate()).rejects.toThrow('channel_limit');

      expect(world.posts()).toEqual([]);
    });
  });

  describe('the caption of a visual output', () => {
    const createCaptionWorld = (
      format: 'image' | 'carousel' | 'video' | 'short' = 'image',
    ) => {
      const world = createWorld();
      Object.assign(world.request.admission.scope, { format });
      Object.assign(world.request.input, { format: 'text' });
      world.request.isVisualCaption = true;
      return world;
    };

    it('is a plain paid text draft that composition will link, review and score', async () => {
      const world = createCaptionWorld('carousel');

      await expect(world.generate()).resolves.toMatchObject({
        kind: 'completed',
      });

      expect(visible(world)).toEqual([
        expect.objectContaining({
          category: 'TEXT',
          format: PostFormat.STANDARD,
          ingredients: [],
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
      ]);
      expect(response.bindings).toEqual([]);
      expect(world.followUps).toEqual([]);
      expect(world.credits.wallet.balance).toBe(100 - PRICE);
    });

    it('is discarded when the receipt stops it', async () => {
      const world = createCaptionWorld();
      world.model.blockedBy = 'brand_validation_blocked';

      await expect(world.generate()).resolves.toMatchObject({
        kind: 'stopped',
      });

      expect(world.posts()).toHaveLength(1);
      expect(visible(world)).toEqual([]);
    });

    it('is refused for a text output or a thread input', async () => {
      const textOutput = createWorld();
      textOutput.request.isVisualCaption = true;
      const thread = createCaptionWorld();
      Object.assign(thread.request.input, { format: 'thread' });

      await expect(textOutput.generate()).rejects.toThrow(
        'request_scope_changed',
      );
      await expect(thread.generate()).rejects.toThrow('request_scope_changed');

      expect(thread.modelCalls).toEqual([]);
    });
  });
});
