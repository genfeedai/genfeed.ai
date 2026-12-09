import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelLifecycle } from '@genfeedai/contracts';
import type { ExecutableNode } from '@genfeedai/workflows/engine';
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
    prisma: { model: { findMany } } as unknown as PrismaService,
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
      { key: 'google/veo-3', label: 'Veo 3', lifecycle: ModelLifecycle.LEGACY },
    ]);
    await expect(
      assertNoRetiredWorkflowModels(prisma, 'org', [
        node('google/veo-3'),
        node('owner/never-seen'),
      ]),
    ).resolves.toBeUndefined();
  });
});
