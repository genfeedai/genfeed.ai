import { ORG } from '@api/collections/post-groups/services/post-groups.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  BRAND,
  caller,
  createContentEngineWorld,
  MEDIA_CREDITS,
  OTHER_BRAND,
  OTHER_ORG,
  POST_CREDITS,
  picture,
  REQUEST,
  writing,
} from '@api/services/content-engine/content-engine.world.testing';
import type { StepResult } from '@api/services/content-orchestration/pipeline.interfaces';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ContentPlanItemStatus,
  ContentPlanItemType,
  ContentPlanStatus,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const PERIOD = { periodEnd: '2026-07-13', periodStart: '2026-07-06' };
const DAY_MS = 24 * 60 * 60 * 1000;

describe('Content plans', () => {
  let world: ReturnType<typeof createContentEngineWorld>;

  const open = (balance?: number) => {
    world = createContentEngineWorld({ balance });
  };
  /** The model plans these items, and the plan is saved. */
  const plan = async (
    ...items: ReturnType<typeof writing>[]
  ): Promise<string> => {
    world.providers.plan = items;
    await world.controller.generatePlan(REQUEST, caller(), BRAND, PERIOD);
    return String(world.rows('contentPlan').at(-1)?.id);
  };
  const run = (planId: string) =>
    world.controller.executePlan(caller(), BRAND, planId);
  const planOf = (planId: string) => world.plans.getByIdOrFail(ORG, planId);
  const itemsOf = (planId: string) => world.items.listByPlan(ORG, planId);
  const itemIds = async (planId: string) =>
    (await itemsOf(planId)).map(({ id }) => String(id));
  const livePosts = (): readonly Row[] =>
    world.rows('post').filter(({ isDeleted }) => !isDeleted);
  const failWriting = (message: string) => {
    const { write } = world.providers;
    world.providers.write = async () => {
      throw new Error(message);
    };
    return () => {
      world.providers.write = write;
    };
  };

  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date('2026-07-06T08:00:00.000Z'),
      toFake: ['Date'],
    });
    open();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('when a member manages plans', () => {
    const api = () => world.controller;

    it('saves what the model planned as a draft with waiting items', async () => {
      const planId = await plan(writing('cash flow'), picture('a warehouse'));

      expect(
        await api().getPlan(REQUEST, caller(), BRAND, planId),
      ).toMatchObject({
        items: {
          data: [
            {
              attributes: {
                platforms: ['twitter'],
                prompt: 'Write about cash flow',
                status: ContentPlanItemStatus.PENDING,
                topic: 'cash flow',
                type: ContentPlanItemType.SKILL,
              },
            },
            {
              attributes: {
                pipelineSteps: [
                  {
                    aspectRatio: '1:1',
                    model: 'fal',
                    prompt: 'A picture of a warehouse',
                    type: 'text-to-image',
                  },
                ],
                type: ContentPlanItemType.MEDIA_PIPELINE,
              },
            },
          ],
        },
        plan: {
          data: {
            attributes: {
              createdBy: 'user-1',
              itemCount: 2,
              name: 'Planned week',
              status: ContentPlanStatus.DRAFT,
            },
            id: planId,
          },
        },
      });
    });

    it('lists, renames and deletes a plan of the organization', async () => {
      const planId = await plan(writing('cash flow'));
      const list = async (organizationId?: string) =>
        api().listPlans(REQUEST, caller(organizationId), BRAND);

      await api().updatePlan(REQUEST, caller(), BRAND, planId, {
        name: 'Cash week',
      });
      expect(await list()).toMatchObject({
        data: [{ attributes: { name: 'Cash week' }, id: planId }],
      });
      expect(await list(OTHER_ORG)).toMatchObject({ data: [] });
      expect(
        await api().listPlans(REQUEST, caller(), BRAND, { limit: 1, page: 2 }),
      ).toMatchObject({ data: [] });

      await api().deletePlan(caller(), BRAND, planId);
      expect(await list()).toMatchObject({ data: [] });
      expect(world.rows('contentPlanItem')).toMatchObject([
        { isDeleted: true },
      ]);
    });

    it('does not show, rename or delete the plan of another organization', async () => {
      const planId = await plan(writing('cash flow'));
      const stranger = caller(OTHER_ORG);

      for (const attempt of [
        () => api().getPlan(REQUEST, stranger, BRAND, planId),
        () =>
          api().updatePlan(REQUEST, stranger, BRAND, planId, { name: 'Taken' }),
        () => api().deletePlan(stranger, BRAND, planId),
      ])
        await expect(attempt()).rejects.toThrow('not found');

      expect((await planOf(planId)).name).toBe('Planned week');
      expect(await itemsOf(planId)).toHaveLength(1);
    });

    it('answers "not found" for the plan of another brand and leaves it alone', async () => {
      const planId = await plan(writing('cash flow'));
      const [itemId] = await itemIds(planId);
      world.seed('brand', { id: OTHER_BRAND, organizationId: ORG });

      for (const attempt of [
        () => api().getPlan(REQUEST, caller(), OTHER_BRAND, planId),
        () =>
          api().updatePlan(REQUEST, caller(), OTHER_BRAND, planId, {
            name: 'Taken',
          }),
        () => api().deletePlan(caller(), OTHER_BRAND, planId),
        () => api().executePlan(caller(), OTHER_BRAND, planId),
        () => api().executeItem(caller(), OTHER_BRAND, planId, itemId),
      ])
        await expect(attempt()).rejects.toBeInstanceOf(NotFoundException);

      expect(await planOf(planId)).toMatchObject({
        name: 'Planned week',
        status: ContentPlanStatus.DRAFT,
      });
      expect(await itemsOf(planId)).toMatchObject([
        { status: ContentPlanItemStatus.PENDING },
      ]);
      expect(world.ledger.charges).toEqual([]);
      expect(livePosts()).toEqual([]);
    });

    it('answers "not found" for an item of another plan', async () => {
      const planId = await plan(writing('cash flow'));
      const [itemId] = await itemIds(planId);
      const otherPlanId = await plan(writing('hiring'));

      await expect(
        api().executeItem(caller(), BRAND, otherPlanId, itemId),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        world.execution.executeSingleItem(
          ORG,
          BRAND,
          otherPlanId,
          'user-1',
          itemId,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(livePosts()).toEqual([]);
    });
  });

  describe('when a plan runs', () => {
    it('turns each item into a draft post and completes the plan', async () => {
      const planId = await plan(writing('cash flow'), picture('a warehouse'));

      expect(await run(planId)).toMatchObject({
        status: 'processed',
        summary: { completed: 2, failed: 0, paused: 0, total: 2 },
      });

      const posts = livePosts();
      expect(posts).toMatchObject([
        {
          brandId: BRAND,
          category: PostCategory.TEXT,
          description: 'Post about cash flow',
          organizationId: ORG,
          platform: 'twitter',
          source: 'content-engine:content-writing',
          targetExecutionState: TargetExecutionState.DRAFT,
          userId: 'user-1',
        },
        {
          category: PostCategory.IMAGE,
          description: 'Show a warehouse',
          platform: 'instagram',
          source: 'content-engine:media-pipeline',
          targetAttachments: ['https://cdn.example.com/1.png'],
          targetExecutionState: TargetExecutionState.DRAFT,
          targetSettings: {
            generation: {
              metadata: {
                contentPlanItemId: (await itemIds(planId))[1],
                pipelineStatus: 'completed',
              },
              platforms: ['instagram'],
              skillSlug: 'media-pipeline',
              type: 'media',
            },
          },
        },
      ]);
      expect(await itemsOf(planId)).toMatchObject([
        {
          confidence: 0.9,
          postId: posts[0].id,
          status: ContentPlanItemStatus.COMPLETED,
        },
        { postId: posts[1].id, status: ContentPlanItemStatus.COMPLETED },
      ]);
      expect(await planOf(planId)).toMatchObject({
        executedCount: 2,
        status: ContentPlanStatus.COMPLETED,
      });
      expect(world.ledger.charges).toEqual([POST_CREDITS, MEDIA_CREDITS]);
    });

    it('charges two items that ask for the same post', async () => {
      await run(await plan(writing('cash flow'), writing('cash flow')));

      expect(livePosts()).toHaveLength(2);
      expect(world.ledger.charges).toEqual([POST_CREDITS, POST_CREDITS]);
    });

    it('links a written post to the item and the run it came from', async () => {
      world.providers.write = async () => ({
        content: 'Post',
        mediaUrls: ['https://cdn.example.com/cover.png'],
        metadata: { keywords: ['cash'] },
      });
      const planId = await plan(writing('cash flow'));
      await run(planId);

      const [post] = livePosts();
      const [itemId] = await itemIds(planId);
      expect(post).toMatchObject({
        targetAttachments: ['https://cdn.example.com/cover.png'],
        targetSettings: {
          generation: {
            confidence: 0.9,
            metadata: {
              contentPlanItemId: itemId,
              keywords: ['cash'],
              workflowExecutionId: post.workflowExecutionId,
            },
            platforms: ['twitter'],
            skillSlug: 'content-writing',
          },
        },
      });
      expect(
        world.row('workflowExecution', String(post.workflowExecutionId)),
      ).toMatchObject({ organizationId: ORG });
    });

    it('is running while its items are made', async () => {
      const planId = await plan(writing('cash flow'));
      const seen: unknown[] = [];
      world.providers.write = async () => {
        const [item] = await itemsOf(planId);
        seen.push((await planOf(planId)).status, item.status);
        return { content: 'Post' };
      };

      await run(planId);

      expect(seen).toEqual([
        ContentPlanStatus.EXECUTING,
        ContentPlanItemStatus.EXECUTING,
      ]);
    });

    it('runs only the items that still wait', async () => {
      const planId = await plan(writing('cash flow'), writing('hiring'));
      const [first] = await itemIds(planId);
      await world.items.updateStatus(ORG, first, ContentPlanItemStatus.SKIPPED);

      await run(planId);

      expect(livePosts().map(({ description }) => description)).toEqual([
        'Post about hiring',
      ]);
      expect((await itemsOf(planId))[0].status).toBe(
        ContentPlanItemStatus.SKIPPED,
      );
    });

    it('makes nothing a second time', async () => {
      const planId = await plan(writing('cash flow'));
      await run(planId);

      expect(await run(planId)).toMatchObject({
        results: [],
        summary: { completed: 0, failed: 0, paused: 0, total: 0 },
      });
      expect(livePosts()).toHaveLength(1);
      expect(world.ledger.charges).toEqual([POST_CREDITS]);
      expect((await planOf(planId)).status).toBe(ContentPlanStatus.COMPLETED);
    });

    it('completes with what worked when one item fails', async () => {
      const planId = await plan(
        writing('cash flow', { skillSlug: 'unknown-skill' }),
        writing('hiring'),
      );

      expect(await run(planId)).toMatchObject({
        summary: { completed: 1, failed: 1, paused: 0, total: 2 },
      });
      const [failed, made] = await itemsOf(planId);
      expect(failed).toMatchObject({
        postId: null,
        status: ContentPlanItemStatus.FAILED,
      });
      expect(failed.error).toContain('unknown-skill');
      expect(made.status).toBe(ContentPlanItemStatus.COMPLETED);
      expect(await planOf(planId)).toMatchObject({
        executedCount: 1,
        status: ContentPlanStatus.COMPLETED,
      });
    });

    it('stays open and charges nothing when every item fails', async () => {
      const planId = await plan(writing('cash flow'), writing('hiring'));
      failWriting('The model is down');

      expect(await run(planId)).toMatchObject({
        summary: { completed: 0, failed: 2, paused: 0, total: 2 },
      });
      for (const item of await itemsOf(planId)) {
        expect(item.status).toBe(ContentPlanItemStatus.FAILED);
        expect(item.error).toContain('The model is down');
      }
      expect(await planOf(planId)).toMatchObject({
        executedCount: 0,
        status: ContentPlanStatus.ACTIVE,
      });
      expect(world.ledger.balance()).toBe(100);
      expect(world.ledger.heldCredits()).toBe(0);
      expect(livePosts()).toEqual([]);
    });

    it('is not found for another organization or once it was deleted', async () => {
      const planId = await plan(writing('cash flow'));
      world.seed('organizationSetting', { organizationId: OTHER_ORG });

      await expect(
        world.controller.executePlan(caller(OTHER_ORG), BRAND, planId),
      ).rejects.toThrow('not found');
      expect((await planOf(planId)).status).toBe(ContentPlanStatus.DRAFT);

      await world.controller.deletePlan(caller(), BRAND, planId);
      await expect(run(planId)).rejects.toThrow('not found');
      expect(await itemsOf(planId)).toEqual([]);
      expect(livePosts()).toEqual([]);
    });
  });

  describe('when an item is written', () => {
    it('gives the skill the brief, the channels and the voice of the brand', async () => {
      await run(
        await plan(
          writing('cash flow', {
            platforms: ['twitter', 'linkedin'],
            skillSlug: 'trend-discovery',
          }),
        ),
      );

      expect(world.written).toEqual([
        {
          params: {
            platforms: ['twitter', 'linkedin'],
            prompt: 'Write about cash flow',
            topic: 'cash flow',
          },
          skill: 'trend-discovery',
          voice: '## Brand Voice\n- Tone: warm',
        },
      ]);
      expect(livePosts()).toMatchObject([
        { source: 'content-engine:trend-discovery' },
      ]);
      // A post for more than one channel has no channel of its own yet.
      expect(livePosts()[0].platform).toBeUndefined();
    });

    it('reads the voice for the person who runs the plan, which the cloud asks for', async () => {
      const planId = await plan(writing('cash flow'));
      vi.stubEnv('GENFEED_CLOUD', 'true');

      await run(planId);

      expect(world.written).toMatchObject([
        { voice: '## Brand Voice\n- Tone: warm' },
      ]);
      expect(await itemsOf(planId)).toMatchObject([
        { error: null, status: ContentPlanItemStatus.COMPLETED },
      ]);
      expect(livePosts()).toHaveLength(1);
    });

    it('writes without a voice when the brand has none', async () => {
      world.providers.voice = null;
      await run(await plan(writing('cash flow')));

      expect(world.written).toMatchObject([
        { skill: 'content-writing', voice: '' },
      ]);
      expect(livePosts()).toHaveLength(1);
    });
  });

  describe('when media is made for an item', () => {
    /** Runs one item with these stored steps and gives what was drawn. */
    const draw = async (steps: Row[], columns: Row = {}) => {
      const planId = await plan(picture('a warehouse'));
      const [itemId] = await itemIds(planId);
      Object.assign(world.row('contentPlanItem', itemId).data as Row, {
        pipelineSteps: steps,
        ...columns,
      });
      await run(planId);
      return (await itemsOf(planId))[0];
    };

    it('draws what the step asks for, with the brief of the item', async () => {
      await run(await plan(picture('a warehouse')));

      expect(world.drawn).toEqual([
        {
          prompt: 'Show a warehouse',
          step: {
            aspectRatio: '1:1',
            model: 'fal',
            prompt: 'A picture of a warehouse',
            type: 'text-to-image',
          },
        },
      ]);
    });

    it('draws a picture, then films it', async () => {
      world.providers.draw = async ({ type }): Promise<StepResult> =>
        type === 'image-to-video'
          ? { contentType: 'video/mp4', url: 'https://cdn.example.com/a.mp4' }
          : { contentType: 'image/png', url: 'https://cdn.example.com/a.png' };

      const item = await draw([
        { aspectRatio: '9:16', model: 'fal', type: 'text-to-image' },
        {
          aspectRatio: '9:16',
          duration: 5,
          model: 'higgsfield',
          prompt: 'Slow pan',
          type: 'image-to-video',
        },
      ]);

      expect(item.status).toBe(ContentPlanItemStatus.COMPLETED);
      expect(world.drawn.map(({ step }) => step)).toEqual([
        // A step without a prompt draws what the item asks for.
        {
          aspectRatio: '9:16',
          model: 'fal',
          prompt: 'Show a warehouse',
          type: 'text-to-image',
        },
        {
          aspectRatio: '9:16',
          duration: 5,
          model: 'higgsfield',
          prompt: 'Slow pan',
          type: 'image-to-video',
        },
      ]);
      // The video starts from the picture that was just drawn.
      expect(world.drawn.map(({ from }) => from)).toEqual([
        undefined,
        'https://cdn.example.com/a.png',
      ]);
      expect(livePosts()[0].targetAttachments).toEqual([
        'https://cdn.example.com/a.png',
        'https://cdn.example.com/a.mp4',
      ]);
      expect(world.ledger.charges).toEqual([MEDIA_CREDITS, MEDIA_CREDITS]);
    });

    it.each([
      [
        'speech from the text and voice of the step',
        {
          model: 'eleven_multilingual_v2',
          text: 'Hello world',
          type: 'text-to-speech',
          voiceId: 'voice-1',
        },
        {},
      ],
      [
        'speech from the brief when the step has no text',
        { model: 'eleven_multilingual_v2', type: 'text-to-speech' },
        { text: 'Show a warehouse', voiceId: '' },
      ],
      [
        'music with the model of the step',
        {
          duration: 30,
          model: MODEL_KEYS.FAL_LYRIA3_PRO,
          prompt: 'Upbeat jazz',
          type: 'text-to-music',
        },
        {},
      ],
      [
        'music from the brief when the step has no prompt',
        { model: MODEL_KEYS.FAL_LYRIA3_PRO, type: 'text-to-music' },
        { prompt: 'Show a warehouse' },
      ],
      [
        'a picture when the kind of step is not known',
        { model: 'fal', type: 'hologram' },
        { prompt: 'Show a warehouse', type: 'text-to-image' },
      ],
    ])('makes %s', async (_name, step, filledIn) => {
      expect((await draw([step])).status).toBe(ContentPlanItemStatus.COMPLETED);

      expect(world.drawn.map((drawn) => drawn.step)).toEqual([
        { ...step, ...filledIn },
      ]);
    });

    it.each([
      ['the topic', { topic: ' A warehouse ' }, {}, 'A warehouse'],
      ['the prompt of a step', { topic: ' ' }, { prompt: 'Dusk' }, 'Dusk'],
      [
        'the text of a step',
        { topic: '' },
        { text: 'Hello', type: 'text-to-speech' },
        'Hello',
      ],
      [
        'the picture of a step',
        { topic: '' },
        {
          imageUrl: 'https://elsewhere.example.com/start.png',
          type: 'image-to-video',
        },
        'https://elsewhere.example.com/start.png',
      ],
    ])(
      'captions the post with %s when the item has no prompt',
      async (_name, columns, step, caption) => {
        await draw([{ model: 'fal', type: 'text-to-image', ...step }], {
          prompt: '',
          ...columns,
        });

        expect(livePosts()).toMatchObject([{ description: caption }]);
      },
    );

    it.each([
      ['has no steps', [], {}, 'at least one pipeline step'],
      [
        'says nothing to make',
        [{ model: 'fal', type: 'text-to-image' }],
        { prompt: '', topic: '' },
        'non-empty content',
      ],
    ])(
      'fails before anything is made when the item %s',
      async (_name, steps, columns, message) => {
        const item = await draw(steps, columns);

        expect(item.status).toBe(ContentPlanItemStatus.FAILED);
        expect(item.error).toContain(message);
        expect(world.drawn).toEqual([]);
        expect(world.ledger.charges).toEqual([]);
      },
    );

    it('keeps the reason when the model fails', async () => {
      world.providers.draw = async () => {
        throw new Error('Model timeout');
      };
      const item = await draw([{ model: 'fal', type: 'text-to-image' }]);

      expect(item.status).toBe(ContentPlanItemStatus.FAILED);
      expect(item.error).toContain('Model timeout');
      expect(world.ledger.balance()).toBe(100);
    });
  });

  describe('when an item runs again', () => {
    it('finishes an item that failed and counts it once', async () => {
      const planId = await plan(writing('cash flow'));
      const [itemId] = await itemIds(planId);
      const repair = failWriting('The model is down');
      await run(planId);
      repair();

      expect(await world.runItem(itemId)).toEqual({
        itemId,
        postId: livePosts()[0].id,
        status: ContentPlanItemStatus.COMPLETED,
      });
      await world.runItem(itemId);

      expect(livePosts()).toHaveLength(1);
      // The attempt that failed and the one that worked.
      expect(world.written).toHaveLength(2);
      expect(world.ledger.charges).toEqual([POST_CREDITS]);
      expect((await planOf(planId)).executedCount).toBe(1);
    });

    it('uses the saved post when only the item was not updated', async () => {
      const planId = await plan(writing('cash flow'));
      await run(planId);
      const [itemId] = await itemIds(planId);
      const [post] = livePosts();
      // The run stopped after the post was saved.
      const item = world.row('contentPlanItem', itemId);
      item.status = ContentPlanItemStatus.EXECUTING;
      item.data = { ...(item.data as Row), postId: undefined };
      world.row('contentPlan', planId).executedCount = 0;

      expect(await world.runItem(itemId)).toMatchObject({ postId: post.id });
      expect((await planOf(planId)).executedCount).toBe(1);
      expect(livePosts()).toEqual([post]);
      expect(world.written).toHaveLength(1);
      expect((await itemsOf(planId))[0]).toMatchObject({
        postId: post.id,
        status: ContentPlanItemStatus.COMPLETED,
      });
    });

    it('keeps the one post of a media item', async () => {
      const planId = await plan(picture('a warehouse'));
      await run(planId);
      const [itemId] = await itemIds(planId);

      expect(await world.runItem(itemId)).toMatchObject({
        postId: livePosts()[0].id,
        status: ContentPlanItemStatus.COMPLETED,
      });
      expect(livePosts()).toHaveLength(1);
      expect(world.drawn).toHaveLength(1);
    });

    it('refuses an item whose post was deleted before it makes another', async () => {
      const planId = await plan(writing('cash flow'));
      await run(planId);
      const [itemId] = await itemIds(planId);
      Object.assign(world.row('post', String(livePosts()[0].id)), {
        isDeleted: true,
      });

      expect(await world.runItem(itemId)).toMatchObject({
        error: expect.stringContaining('was deleted'),
        status: ContentPlanItemStatus.FAILED,
      });
      expect(world.written).toHaveLength(1);
      expect(world.rows('post')).toHaveLength(1);
    });

    describe('after its post could not be saved', () => {
      /** An item that was made and charged, but has no post. */
      const makeWithoutPost = async (
        item: ReturnType<typeof writing>,
      ): Promise<string> => {
        const planId = await plan(item);
        const brand = world.row('brand', BRAND);
        const { draw, write } = world.providers;
        // The brand is gone by the time the post is to be saved.
        const whileBrandIsDeleted =
          <Input, Output>(make: (input: Input) => Promise<Output>) =>
          (input: Input) => {
            brand.isDeleted = true;
            return make(input);
          };
        Object.assign(world.providers, {
          draw: whileBrandIsDeleted(draw),
          write: whileBrandIsDeleted(write),
        });
        await run(planId);
        Object.assign(world.providers, { draw, write });
        brand.isDeleted = false;
        const [stored] = await itemsOf(planId);
        expect(stored.status).toBe(ContentPlanItemStatus.FAILED);
        expect(livePosts()).toEqual([]);
        return String(stored.id);
      };

      it.each([
        ['a written item', writing('cash flow'), POST_CREDITS],
        ['a media item', picture('a warehouse'), MEDIA_CREDITS],
      ])('does not charge %s again', async (_name, item, credits) => {
        const itemId = await makeWithoutPost(item);
        expect(world.ledger.charges).toEqual([credits]);

        expect(await world.runItem(itemId)).toMatchObject({
          status: ContentPlanItemStatus.COMPLETED,
        });
        expect(world.ledger.charges).toEqual([credits]);
        expect(livePosts()).toHaveLength(1);
      });

      it.each<[string, Row]>([
        ['prompt', { prompt: 'Write about dogs' }],
        ['topic', { topic: 'dogs' }],
        ['channels', { platforms: ['linkedin'] }],
        ['skill', { skillSlug: 'trend-discovery' }],
      ])('charges it as new work once its %s changed', async (_name, edit) => {
        const itemId = await makeWithoutPost(writing('cash flow'));
        Object.assign(world.row('contentPlanItem', itemId).data as Row, edit);

        await world.runItem(itemId);

        expect(world.ledger.charges).toEqual([POST_CREDITS, POST_CREDITS]);
      });

      it.each<[string, Row, number]>([
        [
          'steps',
          { pipelineSteps: [{ model: 'other', type: 'text-to-image' }] },
          MEDIA_CREDITS,
        ],
        ['kind', { type: ContentPlanItemType.SKILL }, POST_CREDITS],
      ])(
        'charges media as new work once its %s changed',
        async (_name, edit, credits) => {
          const itemId = await makeWithoutPost(picture('a warehouse'));
          Object.assign(world.row('contentPlanItem', itemId).data as Row, edit);

          await world.runItem(itemId);

          expect(world.ledger.charges).toEqual([MEDIA_CREDITS, credits]);
        },
      );
    });

    it('does not run a plan or an item for another brand', async () => {
      const planId = await plan(writing('cash flow'));
      const [itemId] = await itemIds(planId);

      await expect(
        world.execution.executeSingleItem(
          ORG,
          OTHER_BRAND,
          planId,
          'user-1',
          itemId,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        world.execution.preparePlanExecution(
          ORG,
          OTHER_BRAND,
          planId,
          'user-1',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect((await planOf(planId)).status).toBe(ContentPlanStatus.DRAFT);
    });

    it('does not find an item of another organization', async () => {
      const planId = await plan(writing('cash flow'));
      const [itemId] = await itemIds(planId);

      await expect(
        world.execution.executeSingleItem(
          OTHER_ORG,
          BRAND,
          planId,
          'user-1',
          itemId,
        ),
      ).rejects.toThrow('not found');
      expect((await itemsOf(planId))[0].status).toBe(
        ContentPlanItemStatus.PENDING,
      );
    });
  });

  describe('when the wallet runs out', () => {
    beforeEach(() => open(POST_CREDITS + 2));

    it('keeps what was made and waits with the rest', async () => {
      const planId = await plan(writing('cash flow'), writing('hiring'));

      expect(await run(planId)).toMatchObject({
        results: [
          { status: ContentPlanItemStatus.COMPLETED },
          {
            requiredCredits: POST_CREDITS,
            status: ContentPlanItemStatus.PENDING,
          },
        ],
        summary: { completed: 1, failed: 0, paused: 1, total: 2 },
      });
      expect(await planOf(planId)).toMatchObject({
        config: { pausedRequiredCredits: POST_CREDITS },
        executedCount: 1,
        status: ContentPlanStatus.PAUSED,
      });
      expect((await itemsOf(planId))[1]).toMatchObject({
        error: null,
        status: ContentPlanItemStatus.PENDING,
      });
      expect(world.written).toHaveLength(1);
    });

    it('lets a picture wait like a written post', async () => {
      const planId = await plan(writing('cash flow'), picture('a warehouse'));

      expect(await run(planId)).toMatchObject({
        summary: { completed: 1, failed: 0, paused: 1, total: 2 },
      });
      expect(await planOf(planId)).toMatchObject({
        config: { pausedRequiredCredits: MEDIA_CREDITS },
        status: ContentPlanStatus.PAUSED,
      });
      const [, waiting] = await itemsOf(planId);
      expect(waiting).toMatchObject({
        error: null,
        status: ContentPlanItemStatus.PENDING,
      });
      expect(world.drawn).toEqual([]);

      world.ledger.topUp(MEDIA_CREDITS);
      expect(await world.runItem(String(waiting.id))).toMatchObject({
        status: ContentPlanItemStatus.COMPLETED,
      });
      expect(world.ledger.charges).toEqual([POST_CREDITS, MEDIA_CREDITS]);
    });

    it('pays once for the picture when only the film has to wait', async () => {
      open(MEDIA_CREDITS + 2);
      world.providers.draw = async ({ type }): Promise<StepResult> =>
        type === 'text-to-image'
          ? { contentType: 'image/png', url: 'https://cdn.example.com/a.png' }
          : { contentType: 'video/mp4', url: 'https://cdn.example.com/a.mp4' };
      const planId = await plan(
        picture('a warehouse', {
          pipelineSteps: [
            { model: 'fal', prompt: 'A warehouse', type: 'text-to-image' },
            { model: 'fal', prompt: 'Zoom in', type: 'image-to-video' },
          ],
        }),
      );
      const [itemId] = await itemIds(planId);

      expect(await world.runItem(itemId)).toMatchObject({
        requiredCredits: MEDIA_CREDITS,
        status: ContentPlanItemStatus.PENDING,
      });
      world.ledger.topUp(MEDIA_CREDITS);
      expect(await world.runItem(itemId)).toMatchObject({
        status: ContentPlanItemStatus.COMPLETED,
      });

      expect(world.ledger.charges).toEqual([MEDIA_CREDITS, MEDIA_CREDITS]);
      expect(livePosts()).toHaveLength(1);
    });

    it('waits for the cheapest of the items it could not pay for', async () => {
      const planId = await plan(writing('cash flow'));
      const refused = (requiredCredits: number) => ({
        result: {
          itemId: `item-${requiredCredits}`,
          requiredCredits,
          status: ContentPlanItemStatus.PENDING,
        },
      });

      const { summary } = await world.execution.finalizePlanExecution(
        ORG,
        BRAND,
        planId,
        { results: [refused(20), refused(8), refused(12)] },
      );

      expect(summary).toEqual({ completed: 0, failed: 0, paused: 3, total: 3 });
      expect((await planOf(planId)).config).toMatchObject({
        pausedRequiredCredits: 8,
      });
    });

    it('is picked up by the sweep once the wallet can pay, not before', async () => {
      world.providers.plan = [writing('cash flow'), writing('hiring')];
      expect(await world.produce()).toMatchObject({ processed: 1, skipped: 0 });
      expect(await world.produce()).toMatchObject({ processed: 0, skipped: 1 });
      expect(livePosts()).toHaveLength(1);

      world.ledger.topUp(POST_CREDITS - 2);
      expect(await world.produce()).toMatchObject({ processed: 1, skipped: 0 });

      expect(world.rows('contentPlan')).toHaveLength(1);
      expect(livePosts()).toHaveLength(2);
      expect(
        await planOf(String(world.rows('contentPlan')[0].id)),
      ).toMatchObject({
        executedCount: 2,
        status: ContentPlanStatus.COMPLETED,
      });
      expect(world.ledger.charges).toEqual([POST_CREDITS, POST_CREDITS]);
    });
  });

  it('plans the next week only when the current one is over', async () => {
    world.providers.plan = [writing('cash flow')];
    await world.produce();
    vi.setSystemTime(Date.now() + 6 * DAY_MS);
    expect(await world.produce()).toMatchObject({ processed: 0, skipped: 1 });
    vi.setSystemTime(Date.now() + DAY_MS);
    expect(await world.produce()).toMatchObject({ processed: 1, skipped: 0 });

    expect(world.rows('contentPlan')).toHaveLength(2);
    expect(livePosts()).toHaveLength(2);
  });
});
