import {
  createTurboProjectsWorld,
  SCOPE,
  type TurboProjectsWorld,
} from '@api/collections/turbo-projects/services/turbo-projects.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { SearchBaseQueryDto } from '@api/helpers/dto/search-base-query.dto';
import { OTHER_ORG } from '@api/services/turbo-run/turbo-run.world.testing';
import {
  IngredientCategory,
  TargetExecutionState,
  TurboProjectItemStatus,
  TurboProjectKind,
  TurboProjectStatus,
  TurboProjectStep,
} from '@genfeedai/contracts';
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

let world: TurboProjectsWorld;
beforeEach(() => {
  world = createTurboProjectsWorld();
});

const stored = (id = 'project-1') => world.row('turboProject', id);
const storedItem = (id: string) => world.row('turboProjectItem', id);
const liveItems = () =>
  world.rows('turboProjectItem').filter((item) => !item.isDeleted);
const failed = (overrides: Record<string, unknown> = {}) => {
  world.project({ status: TurboProjectStatus.PARTIAL_FAILURE });
  world.projectItem('item-1', {
    status: TurboProjectItemStatus.FAILED,
    ...overrides,
  });
};
const idea = (id: string) => ({
  caption: `Caption ${id}`,
  format: 'image' as const,
  hook: 'Hook',
  id,
  platformHints: [],
  visualPrompt: 'A product on a table',
});
const ideaProject = (status = TurboProjectStatus.DRAFT) => {
  world.project({
    kind: TurboProjectKind.IDEAS,
    status,
    step: TurboProjectStep.IDEAS,
    workflowId: null,
  });
};

const query = (filters: Partial<SearchBaseQueryDto>) =>
  filters as SearchBaseQueryDto;

describe('creating a project', () => {
  const create = (kind: TurboProjectKind, scope = SCOPE) =>
    world.projects.create({ brandId: 'brand-1', kind }, scope);

  it('keeps idea projects behind the platform flag, except for superadmins', async () => {
    world.settings.areIdeasEnabled = false;

    await expect(create(TurboProjectKind.IDEAS)).rejects.toThrow(
      NotFoundException,
    );
    expect(world.rows('turboProject')).toEqual([]);

    await create(TurboProjectKind.IDEAS, { ...SCOPE, isSuperAdmin: true });
    await create(TurboProjectKind.WORKFLOW);
    expect(world.rows('turboProject')).toHaveLength(2);
  });

  it('opens an idea project on the ideas step with default idea choices', async () => {
    const project = await create(TurboProjectKind.IDEAS);

    expect(project).toMatchObject({
      name: 'Idea project',
      settings: { ideas: { count: 6, formats: ['image', 'video'] } },
      status: TurboProjectStatus.DRAFT,
      step: TurboProjectStep.IDEAS,
    });
    expect(stored(project.id)).toMatchObject({
      organizationId: 'org-1',
      userId: 'user-1',
    });
  });

  it('refuses a brand or a workflow of another organization', async () => {
    world.seed('brand', { id: 'brand-x', organizationId: OTHER_ORG });
    world.seed('workflow', { id: 'workflow-x', organizationId: OTHER_ORG });

    await expect(
      world.projects.create(
        { brandId: 'brand-x', kind: TurboProjectKind.WORKFLOW },
        SCOPE,
      ),
    ).rejects.toThrow('Brand');
    await expect(
      world.projects.create(
        {
          brandId: 'brand-1',
          kind: TurboProjectKind.WORKFLOW,
          workflowId: 'workflow-x',
        },
        SCOPE,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(world.rows('turboProject')).toEqual([]);
  });
});

describe('listing and opening projects', () => {
  it('pages the organization projects with the totals the list shows', async () => {
    for (let index = 0; index < 5; index++) world.project({ id: `p-${index}` });
    world.project({ id: 'foreign', organizationId: OTHER_ORG });

    const result = await world.projects.list(
      SCOPE,
      query({ limit: 2, page: 2 }),
    );

    expect(result).toMatchObject({
      hasNextPage: true,
      hasPrevPage: true,
      limit: 2,
      page: 2,
      totalDocs: 5,
      totalPages: 3,
    });
    expect(result.docs).toHaveLength(2);
  });

  it('narrows the page and the total by name and brand', async () => {
    world.project({ id: 'spring', name: 'Spring launch' });
    world.project({ id: 'other', name: 'Autumn' });
    world.project({ brandId: 'brand-2', id: 'else', name: 'spring too' });

    const result = await world.projects.list(
      SCOPE,
      query({
        brandId: 'brand-1',
        search: ' Spring ',
      }),
    );

    expect(result.docs.map(({ id }) => id)).toEqual(['spring']);
    expect(result.totalDocs).toBe(1);
  });

  it('counts review inbox decisions before listing', async () => {
    world.project({ status: TurboProjectStatus.REVIEWING });
    world.reviewedItem('item-1');
    world.row('turboRunItem', 'review-item-1').reviewDecision = 'APPROVED';

    const [project] = (await world.projects.list(SCOPE, query({}))).docs;

    expect(project?.itemCounts).toMatchObject({ approved: 1, ready: 0 });
  });

  it('hides a project from another organization', async () => {
    world.project({ organizationId: OTHER_ORG });

    await expect(world.projects.findOne('project-1', SCOPE)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('collecting inputs', () => {
  beforeEach(() => {
    world.project();
    for (const [id, category] of [
      ['input-item-1', IngredientCategory.IMAGE],
      ['clip', IngredientCategory.VIDEO],
      ['song', IngredientCategory.MUSIC],
    ])
      world.seed('ingredient', { category, id, organizationId: 'org-1' });
    world.seed('ingredient', {
      category: IngredientCategory.IMAGE,
      id: 'foreign',
      organizationId: OTHER_ORG,
    });
  });
  const add = (...ids: string[]) =>
    world.projects.addItems(
      'project-1',
      { inputs: ids.map((ingredientId) => ({ ingredientId })) },
      SCOPE,
    );

  it('adds each image or video once, after the inputs already there', async () => {
    world.projectItem('item-1', { position: 0 });

    const project = await add('input-item-1', 'clip', 'clip');

    expect(project.items).toEqual([
      expect.objectContaining({ inputIngredientId: 'input-item-1' }),
      expect.objectContaining({
        inputCategory: IngredientCategory.VIDEO,
        inputIngredientId: 'clip',
        position: 1,
        status: TurboProjectItemStatus.PENDING,
      }),
    ]);
    expect(stored().revision).toBe(1);
  });

  it.each([
    ['song', 'accept images and videos'],
    ['foreign', 'do not belong to this organization'],
  ])('refuses the input %s', async (id, message) => {
    await expect(add(id)).rejects.toThrow(message);
    expect(liveItems()).toEqual([]);
  });

  it('refuses more inputs than a project holds', async () => {
    for (let index = 0; index < 100; index++)
      world.projectItem(`item-${index}`);

    await expect(add('clip')).rejects.toThrow('accepts at most');
    expect(liveItems()).toHaveLength(100);
  });

  it('cannot land an input after a start that got the project first', async () => {
    world.projectItem('item-1');

    const [started, added] = await Promise.allSettled([
      world.projects.start('project-1', SCOPE),
      add('clip'),
    ]);

    expect(started.status).toBe('fulfilled');
    expect(added).toMatchObject({
      reason: expect.any(BadRequestException),
      status: 'rejected',
    });
    expect(liveItems()).toHaveLength(1);
  });

  it.each([
    ['deleted', () => world.projects.remove('project-1', SCOPE)],
    [
      'stripped of an input',
      () => world.projects.removeItem('project-1', 'item-1', SCOPE),
    ],
    [
      'pointed at another workflow',
      () =>
        world.projects.update('project-1', { workflowId: 'workflow-1' }, SCOPE),
    ],
  ])('cannot be %s while a start has it', async (_label, change) => {
    world.projectItem('item-1');

    const [started, changed] = await Promise.allSettled([
      world.projects.start('project-1', SCOPE),
      change(),
    ]);

    expect(started.status).toBe('fulfilled');
    expect(changed.status).toBe('rejected');
    expect(liveItems()).toHaveLength(1);
  });

  it('removes an input of a draft only', async () => {
    world.projectItem('item-1');
    world.projectItem('item-2');

    const project = await world.projects.removeItem(
      'project-1',
      'item-1',
      SCOPE,
    );

    expect(project.items?.map(({ id }) => id)).toEqual(['item-2']);
    expect(stored().revision).toBe(1);
    stored().status = TurboProjectStatus.GENERATING;
    await expect(
      world.projects.removeItem('project-1', 'item-2', SCOPE),
    ).rejects.toThrow('before the project starts');
    expect(storedItem('item-2').isDeleted).toBe(false);
  });

  it('replaces the ideas of an idea project', async () => {
    stored().kind = TurboProjectKind.IDEAS;
    world.projectItem('old');

    const project = await world.projects.addItems(
      'project-1',
      { ideas: [idea('a'), idea('b')] },
      SCOPE,
    );

    expect(project.items?.map(({ caption }) => caption)).toEqual([
      'Caption a',
      'Caption b',
    ]);
    expect(storedItem('old').isDeleted).toBe(true);
    expect(stored().revision).toBe(1);
  });
});

describe('editing a project', () => {
  beforeEach(() => {
    world.seed('workflow', { id: 'workflow-2', organizationId: 'org-1' });
    world.seed('workflow', { id: 'workflow-x', organizationId: OTHER_ORG });
  });
  const change = (workflowId: string) =>
    world.projects.update('project-1', { workflowId }, SCOPE);

  it('changes the workflow of a draft and moves its revision', async () => {
    world.project();

    await change('workflow-2');

    expect(stored()).toMatchObject({ revision: 1, workflowId: 'workflow-2' });
  });

  it.each([
    ['once the project started', TurboProjectStatus.GENERATING, 'workflow-2'],
    ['to a foreign workflow', TurboProjectStatus.DRAFT, 'workflow-x'],
  ])('refuses a new workflow %s', async (_label, status, workflowId) => {
    world.project({ status });

    await expect(change(workflowId)).rejects.toThrow();
    expect(stored().workflowId).toBe('workflow-1');
  });

  it('writes a caption edit to the review draft too', async () => {
    world.project({ status: TurboProjectStatus.REVIEWING });
    world.reviewedItem('item-1');

    await world.projects.updateItem(
      'project-1',
      'item-1',
      { caption: 'Edited in Turbo' },
      SCOPE,
    );

    expect(storedItem('item-1').caption).toBe('Edited in Turbo');
    expect(world.row('post', 'post-item-1').description).toBe(
      'Edited in Turbo',
    );
  });

  it('leaves a post that is no longer a draft as it is', async () => {
    world.project({ status: TurboProjectStatus.REVIEWING });
    world.reviewedItem('item-1');
    world.row('post', 'post-item-1').targetExecutionState =
      TargetExecutionState.SCHEDULED;

    await world.projects.updateItem(
      'project-1',
      'item-1',
      { caption: 'Too late' },
      SCOPE,
    );

    expect(world.row('post', 'post-item-1').description).toBe('Stored caption');
  });

  it('waits for a scheduling run before editing, and then refuses', async () => {
    world.project({ status: TurboProjectStatus.REVIEWING });
    world.reviewedItem('item-1', 'approved');

    const [scheduled, edited] = await Promise.allSettled([
      world.scheduling.schedule(
        'project-1',
        { targets: [{ credentialId: 'credential-1', platform: 'twitter' }] },
        SCOPE,
      ),
      world.projects.updateItem(
        'project-1',
        'item-1',
        { caption: 'Edited mid-schedule' },
        SCOPE,
      ),
    ]);

    expect(scheduled.status).toBe('fulfilled');
    expect(edited).toMatchObject({ status: 'rejected' });
    expect(world.row('post', 'post-item-1').description).toBe('Stored caption');
  });

  it('deletes a project with its items, unless something is generating', async () => {
    world.project();
    world.projectItem('item-1', { status: TurboProjectItemStatus.GENERATING });

    await expect(world.projects.remove('project-1', SCOPE)).rejects.toThrow(
      'Wait for generation to finish',
    );
    expect(stored().isDeleted).toBe(false);

    storedItem('item-1').status = TurboProjectItemStatus.FAILED;
    await world.projects.remove('project-1', SCOPE);

    expect(stored().isDeleted).toBe(true);
    expect(liveItems()).toEqual([]);
  });
});

describe('starting a workflow project', () => {
  beforeEach(() => {
    world.project();
    world.projectItem('item-1');
    world.projectItem('item-2');
  });
  const start = () => world.projects.start('project-1', SCOPE);

  it('claims the project and every input before one workflow run starts', async () => {
    let claimed: unknown;
    world.engine.onStart = () => {
      claimed = structuredClone({
        items: world.rows('turboProjectItem').map((item) => ({
          index: item.workflowItemIndex,
          status: item.status,
        })),
        status: stored().status,
      });
    };

    await start();

    expect(claimed).toEqual({
      items: [
        { index: 0, status: TurboProjectItemStatus.GENERATING },
        { index: 1, status: TurboProjectItemStatus.GENERATING },
      ],
      status: TurboProjectStatus.GENERATING,
    });
    expect(world.batches).toEqual([
      {
        idempotencyKey: expect.stringMatching(
          /^turbo-project:project-1:start:/,
        ),
        ingredientIds: ['input-item-1', 'input-item-2'],
        organizationId: 'org-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
      },
    ]);
    expect(storedItem('item-2').workflowExecutionId).toBe('execution-1');
    expect(stored().step).toBe(TurboProjectStep.REVIEW);
  });

  it('starts one run for a double submit', async () => {
    const results = await Promise.allSettled([start(), start()]);

    expect(results.map(({ status }) => status)).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(world.batches).toHaveLength(1);
  });

  it('refuses a start whose draft was taken between reading and claiming', async () => {
    world.world.onQuery = (statement) => {
      if (statement === 'turboProject.updateMany')
        stored().status = TurboProjectStatus.GENERATING;
    };

    await expect(start()).rejects.toThrow(ConflictException);
    expect(world.batches).toEqual([]);
  });

  it('returns to a draft when the run cannot start', async () => {
    world.engine.startError = new Error('no immutable version');

    await expect(start()).rejects.toThrow('no immutable version');

    expect(stored()).toMatchObject({
      status: TurboProjectStatus.DRAFT,
      step: TurboProjectStep.INPUTS,
    });
    expect(storedItem('item-1')).toMatchObject({
      dispatchedAt: null,
      status: TurboProjectItemStatus.PENDING,
    });
  });

  it.each([
    [
      'without inputs',
      () => {
        for (const item of liveItems()) item.isDeleted = true;
      },
    ],
    ['without a workflow', () => (stored().workflowId = null)],
  ])('refuses to start %s', async (_label, arrange) => {
    arrange();

    await expect(start()).rejects.toThrow(BadRequestException);
    expect(world.batches).toEqual([]);
  });
});

describe('retrying a failed item', () => {
  const retry = () => world.projects.retryItem('project-1', 'item-1', SCOPE);

  it('claims the next attempt, then reruns only that input under its own key', async () => {
    failed({
      error: 'Upscaler timed out',
      retryCount: 2,
      workflowExecutionId: 'old',
      workflowItemIndex: 3,
    });
    world.projectItem('item-2', { status: TurboProjectItemStatus.READY });
    let claimed: unknown;
    world.engine.onStart = () => {
      claimed = structuredClone([stored(), storedItem('item-1')]);
    };

    await retry();

    expect(claimed).toEqual([
      expect.objectContaining({ status: TurboProjectStatus.GENERATING }),
      expect.objectContaining({
        error: null,
        retryCount: 3,
        status: TurboProjectItemStatus.GENERATING,
        workflowExecutionId: null,
        workflowItemIndex: 0,
      }),
    ]);
    expect(world.batches).toEqual([
      expect.objectContaining({
        idempotencyKey: 'turbo-project-item:item-1:retry:3',
        ingredientIds: ['input-item-1'],
      }),
    ]);
    expect(storedItem('item-1').workflowExecutionId).toBe('execution-1');
    expect(storedItem('item-2').status).toBe(TurboProjectItemStatus.READY);
  });

  it('starts and bills one run for two retries at once', async () => {
    failed();

    const results = await Promise.allSettled([retry(), retry()]);

    expect(results.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(world.batches).toHaveLength(1);
    expect(storedItem('item-1').retryCount).toBe(1);
  });

  it('does not run an item another request claimed in between', async () => {
    failed();
    world.world.onQuery = (statement) => {
      if (statement === 'turboProjectItem.updateMany')
        storedItem('item-1').retryCount = 9;
    };

    await expect(retry()).rejects.toThrow(ConflictException);
    expect(world.batches).toEqual([]);
  });

  it('starts nothing when the project cannot be marked generating', async () => {
    failed();
    world.world.onQuery = (statement) => {
      if (statement === 'turboProject.updateMany')
        throw new Error('write failed');
    };

    await expect(retry()).rejects.toThrow('write failed');
    expect(world.batches).toEqual([]);
    expect(storedItem('item-1')).toMatchObject({
      retryCount: 0,
      status: TurboProjectItemStatus.FAILED,
    });
  });

  it('returns the item to failed when the run cannot start', async () => {
    failed();
    world.engine.startError = new Error('Queue unavailable');

    await expect(retry()).rejects.toThrow('Queue unavailable');
    expect(storedItem('item-1')).toMatchObject({
      error: 'Queue unavailable',
      status: TurboProjectItemStatus.FAILED,
    });
  });

  it('keeps a started, paid run generating when its link cannot be saved', async () => {
    failed();
    world.world.onQuery = (statement, args) => {
      const data = args.data as { workflowExecutionId?: string } | undefined;
      if (
        statement === 'turboProjectItem.updateMany' &&
        data?.workflowExecutionId
      )
        throw new Error('connection reset');
    };

    await retry();

    expect(world.batches).toHaveLength(1);
    expect(storedItem('item-1').status).toBe(TurboProjectItemStatus.GENERATING);
  });

  it('only retries failed items of this project', async () => {
    failed({ status: TurboProjectItemStatus.READY });

    await expect(retry()).rejects.toThrow('Only a failed item');
    await expect(
      world.projects.retryItem('project-1', 'missing', SCOPE),
    ).rejects.toThrow(NotFoundException);
    expect(world.batches).toEqual([]);
  });
});

describe('idea projects', () => {
  const seedIdeas = (status = TurboProjectStatus.DRAFT) => {
    ideaProject(status);
    world.projectItem('item-1', {
      idea: idea('a'),
      inputIngredientId: null,
      status:
        status === TurboProjectStatus.DRAFT
          ? TurboProjectItemStatus.PENDING
          : TurboProjectItemStatus.FAILED,
    });
  };

  it('generates against the accepted quote, without a workflow run', async () => {
    seedIdeas();
    const quote = await world.projects.quote('project-1', {}, SCOPE);

    const project = await world.projects.start('project-1', SCOPE, quote.id);

    expect(project.status).toBe(TurboProjectStatus.GENERATING);
    expect(world.jobs).toEqual([
      expect.objectContaining({ itemId: 'item-1', projectId: 'project-1' }),
    ]);
    expect(world.batches).toEqual([]);
  });

  it('retries a failed idea against a fresh quote', async () => {
    seedIdeas(TurboProjectStatus.PARTIAL_FAILURE);
    const quote = await world.projects.quote(
      'project-1',
      { itemIds: ['item-1'] },
      SCOPE,
    );

    const project = await world.projects.retryItem(
      'project-1',
      'item-1',
      SCOPE,
      quote.id,
    );

    expect(project.status).toBe(TurboProjectStatus.GENERATING);
    expect(world.jobs).toHaveLength(1);
  });

  it('quotes only idea projects', async () => {
    world.project();

    await expect(world.projects.quote('project-1', {}, SCOPE)).rejects.toThrow(
      'Only idea projects are quoted',
    );
  });

  it.each(['quote', 'start', 'retry'] as const)(
    'refuses to %s when idea projects are switched off, except for superadmins',
    async (operation) => {
      seedIdeas(
        operation === 'retry'
          ? TurboProjectStatus.PARTIAL_FAILURE
          : TurboProjectStatus.DRAFT,
      );
      const itemIds = operation === 'retry' ? ['item-1'] : undefined;
      const accepted = await world.projects.quote(
        'project-1',
        { itemIds },
        SCOPE,
      );
      world.settings.areIdeasEnabled = false;
      const send = (scope: typeof SCOPE) =>
        operation === 'quote'
          ? world.projects.quote('project-1', {}, scope)
          : operation === 'start'
            ? world.projects.start('project-1', scope, accepted.id)
            : world.projects.retryItem(
                'project-1',
                'item-1',
                scope,
                accepted.id,
              );

      await expect(send(SCOPE)).rejects.toThrow(
        'Idea projects are not enabled',
      );
      expect(world.jobs).toEqual([]);

      await send({ ...SCOPE, isSuperAdmin: true });
      expect(world.jobs).toHaveLength(operation === 'quote' ? 0 : 1);
    },
  );
});

describe('writing ideas', () => {
  const generate = () =>
    world.projects.generateIdeas(
      'project-1',
      { angle: 'Launch week', count: 3, formats: ['image'] },
      SCOPE,
    );
  beforeEach(() => {
    ideaProject();
    world.writer.ideas = [idea('a')];
  });

  it("writes them against the brand's brief and keeps the choices", async () => {
    const { notice, project } = await generate();

    expect(notice).toBeUndefined();
    expect(project.items?.map(({ caption }) => caption)).toEqual(['Caption a']);
    expect(project.settings.ideas).toMatchObject({
      angle: 'Launch week',
      count: 3,
    });
    expect(world.writer.briefs).toEqual([
      expect.objectContaining({
        brandId: 'brand-1',
        brief: 'Guardrails: never promise cures.',
        organizationId: 'org-1',
      }),
    ]);
  });

  it('says so when they were written from the default style', async () => {
    world.writer.isDefaultStyle = true;

    const { notice } = await generate();

    expect(notice).toContain("Genfeed's default style");
  });

  it('writes nothing without brand context', async () => {
    world.writer.briefText = '';

    await expect(generate()).rejects.toThrow(ServiceUnavailableException);
    expect(world.writer.briefs).toEqual([]);
    expect(stored().settings).toEqual({});
  });

  it('refuses when the platform flag is off', async () => {
    world.settings.areIdeasEnabled = false;

    await expect(generate()).rejects.toThrow(NotFoundException);
    expect(world.writer.briefs).toEqual([]);
  });

  it('drops the ideas when the project changed while they were written', async () => {
    world.writer.onWrite = async () => {
      stored().revision = 7;
    };

    await expect(generate()).rejects.toThrow(ConflictException);
    expect(liveItems()).toEqual([]);
  });
});

describe('reviewing from the project', () => {
  beforeEach(() => {
    world.project({ status: TurboProjectStatus.REVIEWING });
  });
  const decide = (decision: 'approved' | 'rejected', reason?: string) =>
    world.projects.review(
      'project-1',
      { decision, itemIds: ['item-1'], reason },
      SCOPE,
    );

  it('records an approval in the review inbox and mirrors it', async () => {
    world.reviewedItem('item-1');

    const project = await decide('approved');

    expect(world.reviewItem('review-item-1').reviewDecision).toBe('approved');
    expect(world.row('post', 'post-item-1').reviewDecision).toBe('APPROVED');
    expect(project.items?.[0]?.status).toBe(TurboProjectItemStatus.APPROVED);
  });

  it.each([
    ['  Too salesy for our voice  ', 'Too salesy for our voice'],
    ['   ', undefined],
  ])('records a rejection with the reason %j', async (reason, feedback) => {
    world.reviewedItem('item-1', 'approved');

    const project = await decide('rejected', reason);

    expect(world.reviewItem('review-item-1')).toMatchObject({
      reviewDecision: 'rejected',
    });
    expect(world.reviewItem('review-item-1').reviewFeedback).toBe(feedback);
    expect(project.items?.[0]?.status).toBe(TurboProjectItemStatus.REJECTED);
    expect(project.status).toBe(TurboProjectStatus.COMPLETED);
  });

  it('refuses to approve what the inbox already rejected', async () => {
    // Turbo still shows the item ready; the inbox has rejected it.
    world.reviewedItem('item-1');
    world.row('turboRunItem', 'review-item-1').reviewDecision = 'REJECTED';

    await expect(decide('approved')).rejects.toThrow(ConflictException);
    expect(world.row('post', 'post-item-1').reviewDecision).toBeNull();
  });

  it('refuses to reject an item that is already scheduled', async () => {
    world.reviewedItem('item-1', 'approved', { scheduledAt: new Date() });

    await expect(decide('rejected')).rejects.toThrow(BadRequestException);
    expect(world.reviewItem('review-item-1').reviewDecision).toBe('approved');
  });

  it.each([
    ['is still generating', { status: TurboProjectItemStatus.GENERATING }],
    ['has no review item', { reviewItemId: null }],
  ])('refuses an item that %s', async (_label, overrides) => {
    world.reviewedItem('item-1', undefined, overrides);

    await expect(decide('approved')).rejects.toThrow(BadRequestException);
    expect(world.reviewItem('review-item-1').reviewDecision).toBeUndefined();
  });

  it('refuses an item that is not in the project', async () => {
    await expect(decide('approved')).rejects.toThrow(NotFoundException);
  });
});
