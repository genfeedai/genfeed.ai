import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { ModelLifecycle } from '@genfeedai/contracts';
import {
  createExecutableActionNode,
  type ExecutableNode,
} from '@genfeedai/workflows/engine';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';
import { assertNoRetiredWorkflowModels } from './assert-no-retired-workflow-models.util';

type Row = { key: string; label: string; lifecycle: ModelLifecycle };

const node = (model: string, nested = true): ExecutableNode =>
  ({
    config: nested ? { parameters: { model } } : { model },
    id: `node-${model}`,
    type: 'videoGen',
  }) as unknown as ExecutableNode;

const prismaWith = (rows: Row[]) => {
  const findMany = vi.fn().mockResolvedValue(rows);
  return {
    findMany,
    prisma: asPrismaService({ model: { findMany } }),
  };
};

const retired = (key: string): Row => ({
  key,
  label: key,
  lifecycle: ModelLifecycle.RETIRED,
});
const live = (key: string): Row => ({
  key,
  label: key,
  lifecycle: ModelLifecycle.AVAILABLE,
});

describe('assertNoRetiredWorkflowModels', () => {
  it.each([
    'google/veo-3',
    'meta-llama-3.1-405b-instruct',
    'google/imagen-4',
    'openai/sora-2',
    'fal-ai/nano-banana/edit',
    'openai/gpt-image-1.5:old',
    'fal/openai/gpt-image-2/edit',
  ])(
    'stops the saved option %s before the first workflow step even on a fresh install',
    async (key) => {
      const { prisma } = prismaWith([]);
      await expect(
        assertNoRetiredWorkflowModels(prisma, 'org', [
          node('live/model'),
          node(key),
        ]),
      ).rejects.toThrow('was retired. Pick a new model');
    },
  );
  it('does not query when no node names a model', async () => {
    const { findMany, prisma } = prismaWith([]);
    await assertNoRetiredWorkflowModels(prisma, 'org', [
      { config: {}, id: 'a', type: 'delay' } as unknown as ExecutableNode,
    ]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('stops a run that names a retired model by its full key', async () => {
    const { prisma } = prismaWith([retired('kwaivgi/kling-v1.6-pro')]);
    await expect(
      assertNoRetiredWorkflowModels(prisma, 'org', [
        node('kwaivgi/kling-v1.6-pro'),
      ]),
    ).rejects.toBeInstanceOf(RetiredModelException);
  });

  it('stops a run that names a retired model by a short key', async () => {
    const { findMany, prisma } = prismaWith([retired('google/veo-3.1')]);
    await expect(
      assertNoRetiredWorkflowModels(prisma, 'org', [node('veo-3.1', false)]),
    ).rejects.toBeInstanceOf(RetiredModelException);
    const where = findMany.mock.calls[0]?.[0]?.where;
    expect(where.OR).toContainEqual({ key: { endsWith: '/veo-3.1' } });
  });

  it('checks a runtime short key before dispatch even when the saved action names a live model', async () => {
    const { prisma } = prismaWith([
      retired('google/veo-3.1'),
      live('provider/new'),
    ]);
    const action = createExecutableActionNode({
      actionId: 'videoGen',
      id: 'clip',
      parameters: { model: 'provider/new' },
    });
    action.config.model = 'veo-3.1';

    await expect(
      assertNoRetiredWorkflowModels(prisma, 'org', [action]),
    ).rejects.toMatchObject({ modelKey: 'google/veo-3.1' });
  });

  it('allows a live runtime choice over a retired saved key', async () => {
    const { prisma } = prismaWith([
      retired('google/veo-3.1'),
      live('provider/new'),
    ]);
    const action = createExecutableActionNode({
      actionId: 'videoGen',
      id: 'clip',
      parameters: { model: 'veo-3.1' },
    });
    action.config.model = 'provider/new';
    await expect(
      assertNoRetiredWorkflowModels(prisma, 'org', [action]),
    ).resolves.toBeUndefined();
    expect(action.config.parameters).toEqual({ model: 'veo-3.1' });
  });

  it.each([
    ['imageGen', 'nano-banana', 'google/nano-banana'],
    ['imageGen', 'nano-banana-pro', 'google/nano-banana-pro'],
    ['imageGen', 'nano-banana-2', 'google/nano-banana-2'],
    ['videoGen', 'veo-3.1', 'google/veo-3.1'],
    ['videoGen', 'google/veo-3.1', 'google/veo-3.1'],
    ['videoGen', 'veo-3.1-fast', 'google/veo-3.1-fast'],
    ['videoGen', 'seedance-2.0', 'bytedance/seedance-2.0'],
    ['videoGen', 'seedance-2.0-fast', 'bytedance/seedance-2.0-fast'],
    ['videoGen', 'seedance-2.5', 'bytedance/seedance-2.5'],
  ])(
    'resolves saved %s key %s to %s without rewriting it',
    async (actionId, model, key) => {
      const action = createExecutableActionNode({
        actionId,
        id: 'media',
        parameters: { model },
      });
      const legacy = prismaWith([
        { key, label: key, lifecycle: ModelLifecycle.LEGACY },
      ]);
      await assertNoRetiredWorkflowModels(legacy.prisma, 'org', [action]);
      expect(action.config.parameters).toEqual({ model });

      // The very same saved action must stop once its catalog row is retired.
      const { prisma, findMany } = prismaWith([retired(key)]);
      await expect(
        assertNoRetiredWorkflowModels(prisma, 'org', [action]),
      ).rejects.toMatchObject({ modelKey: key });
      expect(findMany.mock.calls[0]?.[0]?.where.OR).toContainEqual({
        key: model === key ? { in: [key] } : { endsWith: `/${model}` },
      });
    },
  );

  it('lets a short key through when a live row shares it', async () => {
    const { prisma } = prismaWith([
      retired('genfeed-ai/flux-dev'),
      live('fal-ai/flux-dev'),
    ]);
    await expect(
      assertNoRetiredWorkflowModels(prisma, 'org', [node('flux-dev')]),
    ).resolves.toBeUndefined();
  });

  it('lets a legacy model and an unknown key through', async () => {
    const { prisma } = prismaWith([
      {
        key: 'google/veo-3.1',
        label: 'Veo 3.1',
        lifecycle: ModelLifecycle.LEGACY,
      },
    ]);
    await expect(
      assertNoRetiredWorkflowModels(prisma, 'org', [
        node('google/veo-3.1'),
        node('owner/never-seen'),
      ]),
    ).resolves.toBeUndefined();
  });
});
