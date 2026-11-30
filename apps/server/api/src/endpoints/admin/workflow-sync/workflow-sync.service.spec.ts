import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { WorkflowCatalogPinService } from '@api/collections/workflows/services/workflow-catalog-pin.service';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminWorkflowSyncService } from './workflow-sync.service';

const PINNED_DIRECTORY = resolve(__dirname, '../../../../../../../workflows');
const COMMIT = 'c'.repeat(40);
/** Newer than the pin built into this release (2026-11-29). */
const NEWER = '2026-12-05T09:00:00Z';
const OLDER = '2026-11-01T09:00:00Z';

type Workflow = Record<string, unknown> & { key: string; label: string };

const pinned = (): Workflow[] =>
  readdirSync(PINNED_DIRECTORY, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(
      (entry) =>
        JSON.parse(
          readFileSync(
            join(PINNED_DIRECTORY, entry.name, 'workflow.json'),
            'utf8',
          ),
        ) as Workflow,
    );

function stubGitHub(workflows: unknown[], committedAt = NEWER) {
  const entries: Record<string, Uint8Array> = {
    'catalog-ccc/README.md': strToU8('catalog'),
  };
  for (const workflow of workflows) {
    const key = (workflow as { key: string }).key;
    entries[`catalog-ccc/workflows/${key}/workflow.json`] = strToU8(
      JSON.stringify(workflow),
    );
  }
  const zip = zipSync(entries);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.startsWith('https://api.github.com/')) {
        return Response.json({
          commit: { committer: { date: committedAt } },
          sha: COMMIT,
        });
      }
      const response = new Response(Uint8Array.from(zip));
      Object.defineProperty(response, 'url', { value: url });
      return response;
    }),
  );
}

function makeService() {
  const pins = {
    builtInSource: {
      commit: 'a'.repeat(40),
      committedAt: new Date('2026-11-29T10:05:44.000Z'),
    },
    save: vi.fn(async () => undefined),
  };
  return {
    pins,
    service: new AdminWorkflowSyncService(
      pins as unknown as WorkflowCatalogPinService,
    ),
  };
}

describe('AdminWorkflowSyncService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults to a dry run that reports unchanged workflows and stores nothing', async () => {
    stubGitHub(pinned());
    const { pins, service } = makeService();

    const review = await service.syncCatalogWorkflows({});

    expect(review.dryRun).toBe(true);
    expect(review.repository).toBe('genfeedai/catalog');
    expect(review.commit).toBe(COMMIT);
    expect(review.totals.unchanged).toBe(review.items.length);
    expect(review.items.length).toBeGreaterThan(20);
    expect(pins.save).not.toHaveBeenCalled();
  });

  it('reports an edited workflow as updated with a diff, and a new key as new', async () => {
    const [first, ...rest] = pinned() as [Workflow, ...Workflow[]];
    stubGitHub([
      { ...first, description: 'A description edited in the catalog.' },
      ...rest,
      { ...first, key: 'brand-new-workflow', label: 'Brand New' },
    ]);
    const { pins, service } = makeService();

    const review = await service.syncCatalogWorkflows({});

    const updated = review.items.find((item) => item.key === first.key);
    expect(updated?.change).toBe('updated');
    expect(updated?.before?.join('\n')).not.toContain('edited in the catalog');
    expect(updated?.after?.join('\n')).toContain('edited in the catalog');
    expect(review.items.find((i) => i.key === 'brand-new-workflow')).toEqual(
      expect.objectContaining({ before: undefined, change: 'new' }),
    );
    expect(review.totals).toEqual(
      expect.objectContaining({ new: 1, updated: 1 }),
    );
    expect(pins.save).not.toHaveBeenCalled();
  });

  it.each([
    ['no ref', {}],
    ['a branch name', { ref: 'master' }],
    ['an abbreviated commit', { ref: 'c'.repeat(7) }],
  ])('refuses a live run with %s before reading GitHub', async (_name, ref) => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { service } = makeService();

    await expect(
      service.syncCatalogWorkflows({ dryRun: false, ...ref }),
    ).rejects.toThrow('full commit SHA');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('stores the reviewed commit on a live run', async () => {
    const [first, ...rest] = pinned() as [Workflow, ...Workflow[]];
    const edited = { ...first, description: 'Edited in the catalog.' };
    stubGitHub([edited, ...rest]);
    const { pins, service } = makeService();

    const review = await service.syncCatalogWorkflows({
      dryRun: false,
      ref: COMMIT,
    });

    expect(review.dryRun).toBe(false);
    expect(pins.save).toHaveBeenCalledTimes(1);
    expect(pins.save).toHaveBeenCalledWith({
      commit: COMMIT,
      committedAt: new Date(NEWER),
      repository: 'genfeedai/catalog',
      workflows: expect.arrayContaining([edited]),
    });
  });

  it('refuses a live run of a commit that the release already carries or predates', async () => {
    stubGitHub(pinned(), OLDER);
    const { pins, service } = makeService();

    await expect(
      service.syncCatalogWorkflows({ dryRun: false, ref: COMMIT }),
    ).rejects.toThrow('not newer than the catalog pinned');
    expect(pins.save).not.toHaveBeenCalled();
  });

  it('refuses the whole refresh when one workflow names an action this build does not know', async () => {
    const [first, ...rest] = pinned() as [Workflow, ...Workflow[]];
    const broken = JSON.parse(JSON.stringify(first)) as {
      nodes: Array<{
        data: { config: Record<string, unknown> };
        type: string;
      }>;
    };
    const action = broken.nodes.find((node) => node.type === 'genfeedAction');
    (action as NonNullable<typeof action>).data.config.actionId =
      'not.a.real.action';
    stubGitHub([broken, ...rest]);
    const { pins, service } = makeService();

    await expect(
      service.syncCatalogWorkflows({ dryRun: false, ref: COMMIT }),
    ).rejects.toThrow(`workflows/${first.key}/workflow.json`);
    expect(pins.save).not.toHaveBeenCalled();
  });

  it('refuses a workflow whose key differs from its folder', async () => {
    const [first] = pinned() as [Workflow];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('https://api.github.com/')) {
          return Response.json({
            commit: { committer: { date: NEWER } },
            sha: COMMIT,
          });
        }
        const response = new Response(
          Uint8Array.from(
            zipSync({
              'catalog-ccc/workflows/other-folder/workflow.json': strToU8(
                JSON.stringify(first),
              ),
            }),
          ),
        );
        Object.defineProperty(response, 'url', { value: url });
        return response;
      }),
    );
    const { service } = makeService();

    await expect(service.syncCatalogWorkflows({})).rejects.toThrow(
      'key must match the folder',
    );
  });

  it('refuses a workflow that takes the id of a code-owned workflow', async () => {
    const [first] = pinned() as [Workflow];
    stubGitHub([{ ...first, key: 'daily-trends-digest' }]);
    const { service } = makeService();

    await expect(service.syncCatalogWorkflows({})).rejects.toThrow(
      'code-owned',
    );
  });

  it('refuses a catalog without workflows', async () => {
    stubGitHub([]);
    const { service } = makeService();

    await expect(service.syncCatalogWorkflows({})).rejects.toThrow(
      'holds no workflows',
    );
  });
});
