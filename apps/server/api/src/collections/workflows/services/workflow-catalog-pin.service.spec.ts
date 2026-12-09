import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  WORKFLOW_CATALOG_DATA,
  WORKFLOW_CATALOG_SOURCE,
} from '@genfeedai/contracts/constants/workflow-catalog.generated';
import type { LoggerService } from '@libs/logger/logger.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkflowCatalogPinService } from './workflow-catalog-pin.service';

const [FIRST, SECOND] = WORKFLOW_CATALOG_DATA;
if (!FIRST || !SECOND) throw new Error('The pinned catalog is empty');
// A stored refresh is newer or older than the pin built into the release.
const DAY_MS = 24 * 60 * 60 * 1000;
const PINNED_AT = new Date(WORKFLOW_CATALOG_SOURCE.committedAt).getTime();
const NEWER = new Date(PINNED_AT + DAY_MS);
const OLDER = new Date(PINNED_AT - 30 * DAY_MS);

const edited = (description: string) => ({ ...FIRST, description });

function makeService(row: unknown) {
  const store = { row };
  const prisma = {
    workflowCatalogPin: {
      findUnique: vi.fn(async () => store.row),
      upsert: vi.fn(
        async (args: { create: Record<string, unknown>; update: object }) => {
          store.row = { ...args.create, ...args.update };
          return store.row;
        },
      ),
    },
  };
  const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  return {
    logger,
    prisma,
    service: new WorkflowCatalogPinService(
      prisma as unknown as PrismaService,
      logger as unknown as LoggerService,
    ),
    store,
  };
}

describe('WorkflowCatalogPinService', () => {
  const originals = [FIRST, SECOND].map((workflow) => ({
    key: workflow.key,
    template: structuredClone(WORKFLOW_TEMPLATES[workflow.key]),
  }));

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    for (const { key, template } of originals) {
      if (template) WORKFLOW_TEMPLATES[key] = structuredClone(template);
    }
  });

  it('uses the pin built into the release when no refresh was stored', async () => {
    const { service } = makeService(null);

    await service.reload();

    expect(WORKFLOW_TEMPLATES[FIRST.key]?.description).toBe(FIRST.description);
  });

  it('applies a stored refresh that is newer than the build', async () => {
    const { service } = makeService({
      commit: 'd'.repeat(40),
      committedAt: NEWER,
      repository: 'genfeedai/catalog',
      workflows: [edited('Edited in the catalog.')],
    });

    await service.reload();

    expect(WORKFLOW_TEMPLATES[FIRST.key]?.description).toBe(
      'Edited in the catalog.',
    );
    expect(WORKFLOW_TEMPLATES[SECOND.key]?.name).toBe(SECOND.label);
  });

  it('ignores a stored refresh that is not newer than the build', async () => {
    const { service } = makeService({
      commit: 'd'.repeat(40),
      committedAt: OLDER,
      repository: 'genfeedai/catalog',
      workflows: [edited('Stale refresh.')],
    });

    await service.reload();

    expect(WORKFLOW_TEMPLATES[FIRST.key]?.description).toBe(FIRST.description);
  });

  it('keeps what is loaded when the read fails, and does not throw', async () => {
    const { logger, prisma, service } = makeService(null);
    prisma.workflowCatalogPin.findUnique.mockRejectedValueOnce(
      new Error('database is down'),
    );

    await expect(service.reload()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalled();
    expect(WORKFLOW_TEMPLATES[FIRST.key]?.description).toBe(FIRST.description);
  });

  it('reports a read that keeps failing the same way once, then again after it recovers', async () => {
    const { logger, prisma, service } = makeService(null);
    const missingTable = () =>
      Object.assign(new Error('The pool is exhausted'), { code: 'P2024' });
    prisma.workflowCatalogPin.findUnique
      .mockRejectedValueOnce(missingTable())
      .mockRejectedValueOnce(missingTable())
      .mockRejectedValueOnce(missingTable())
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(missingTable());

    for (let minute = 0; minute < 5; minute += 1) await service.reload();

    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('treats a table that is not migrated yet as a warning, never an error', async () => {
    const { logger, prisma, service } = makeService(null);
    prisma.workflowCatalogPin.findUnique.mockRejectedValueOnce(
      Object.assign(new Error('The table does not exist'), { code: 'P2021' }),
    );

    await service.reload();

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(WORKFLOW_TEMPLATES[FIRST.key]?.description).toBe(FIRST.description);
  });

  it('leaves out a stored workflow this build refuses and keeps the rest', async () => {
    const { logger, service } = makeService({
      commit: 'd'.repeat(40),
      committedAt: NEWER,
      repository: 'genfeedai/catalog',
      workflows: [
        edited('Edited in the catalog.'),
        { ...SECOND, nodes: [{ id: 'x', type: 'someFutureNode' }] },
      ],
    });
    const secondBefore = WORKFLOW_TEMPLATES[SECOND.key];

    await service.reload();

    expect(WORKFLOW_TEMPLATES[FIRST.key]?.description).toBe(
      'Edited in the catalog.',
    );
    expect(WORKFLOW_TEMPLATES[SECOND.key]).toBe(secondBefore);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(`Refused catalog workflow "${SECOND.key}"`),
    );
  });

  it('stores a refresh, applies it here and merges it with the last one', async () => {
    const { prisma, service, store } = makeService({
      commit: 'd'.repeat(40),
      committedAt: NEWER,
      repository: 'genfeedai/catalog',
      workflows: [edited('First refresh.')],
    });

    await service.save({
      commit: 'e'.repeat(40),
      committedAt: new Date('2026-12-06T09:00:00Z'),
      repository: 'genfeedai/catalog',
      workflows: [{ ...SECOND, description: 'Second refresh.' }],
    });

    expect(prisma.workflowCatalogPin.upsert).toHaveBeenCalledTimes(1);
    const saved = store.row as { commit: string; workflows: unknown[] };
    expect(saved.commit).toBe('e'.repeat(40));
    expect(saved.workflows).toHaveLength(2);
    expect(WORKFLOW_TEMPLATES[FIRST.key]?.description).toBe('First refresh.');
    expect(WORKFLOW_TEMPLATES[SECOND.key]?.description).toBe('Second refresh.');
  });
});
