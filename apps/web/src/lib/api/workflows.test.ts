import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './client';
import type { WorkflowData, WorkflowExport } from './workflows';
import { workflowsApi } from './workflows';

/**
 * A small workflows API behind `fetch`: the real client builds the request and
 * reads the answer, and the specs look at what the server ends up holding.
 */
let rows: Array<Record<string, unknown> & { id: string }>;

function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body ?? null), { status });
}

async function serveWorkflows(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  init.signal?.throwIfAborted();
  const { pathname, searchParams } = new URL(String(input), 'https://app.test');
  const [id, action] = pathname.replace(/^\/v1\/workflows\/?/, '').split('/');
  const body = init.body ? JSON.parse(String(init.body)) : undefined;
  const row = rows.find((candidate) => candidate.id === id);
  const route = [init.method, id && (row ? ':id' : id), action]
    .filter(Boolean)
    .join(' ');

  switch (route) {
    case 'GET': {
      const isReferencable = searchParams.get('referencable') === 'true';
      const search = searchParams.get('search');
      const tag = searchParams.get('tag');
      return answer(
        rows.filter(
          (candidate) =>
            (!isReferencable || candidate.interface) &&
            (!search || String(candidate.label).includes(search)) &&
            (!tag || (candidate.tags as string[]).includes(tag)),
        ),
      );
    }
    case 'GET tags':
      return answer([...new Set(rows.flatMap(({ tags }) => tags as string[]))]);
    case 'GET :id':
      return answer(row);
    case 'GET :id interface':
      return answer(row?.interface);
    case 'GET :id export':
      return answer({ edges: [], name: row?.label, nodes: [] });
    case 'POST': {
      const source = rows.find(({ id }) => id === body.sourceWorkflowId);
      const { sourceWorkflowId: _source, ...fields } = body;
      const created = {
        ...source,
        ...fields,
        ...(source ? { label: `${source.label} (Copy)` } : {}),
        id: `workflow-${rows.length + 1}`,
      };
      rows.push(created);
      return answer(created);
    }
    case 'POST import': {
      const created = { id: `workflow-${rows.length + 1}`, label: body.name };
      rows.push(created);
      return answer(created);
    }
    case 'POST :id validate-reference':
      return body.childWorkflowId === id
        ? answer({ errors: [{ detail: 'Circular reference' }] }, 400)
        : answer(
            rows.find((child) => child.id === body.childWorkflowId)?.interface,
          );
    case 'PATCH :id':
      Object.assign(row ?? {}, body);
      return answer(row);
    case 'DELETE :id':
      rows = rows.filter((candidate) => candidate !== row);
      return answer(null);
    default:
      return answer({ errors: [{ detail: 'Workflow not found' }] }, 404);
  }
}

describe('workflowsApi', () => {
  beforeEach(() => {
    rows = [
      {
        brandId: 'brand-1',
        id: 'workflow-1',
        label: 'Launch reel',
        tags: ['a'],
      },
      {
        id: 'workflow-2',
        interface: { inputs: [], outputs: ['video'] },
        label: 'Upscale',
        tags: ['a', 'b'],
      },
    ];
    vi.stubGlobal('fetch', serveWorkflows);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const ids = (workflows: Array<{ id?: string }>) =>
    workflows.map(({ id }) => id);

  it('lists every workflow, or those matching a search and a tag', async () => {
    expect(ids(await workflowsApi.getAll())).toEqual([
      'workflow-1',
      'workflow-2',
    ]);
    expect(ids(await workflowsApi.getAll({ search: 'Launch reel' }))).toEqual([
      'workflow-1',
    ]);
    expect(ids(await workflowsApi.getAll({ search: 'U', tag: 'b' }))).toEqual([
      'workflow-2',
    ]);
    expect(await workflowsApi.getAllTags()).toEqual(['a', 'b']);
  });

  it('reads one workflow and its interface', async () => {
    expect(await workflowsApi.getById('workflow-1')).toMatchObject({
      label: 'Launch reel',
    });
    expect(await workflowsApi.getInterface('workflow-2')).toEqual({
      inputs: [],
      outputs: ['video'],
    });
  });

  it("reports the API's reason for a workflow that does not exist", async () => {
    const read = workflowsApi.getById('gone');

    await expect(read).rejects.toBeInstanceOf(ApiError);
    await expect(read).rejects.toMatchObject({
      message: 'Workflow not found',
      statusCode: 404,
    });
  });

  it('stores every field of a new workflow', async () => {
    const created = await workflowsApi.create({
      edgeStyle: 'step',
      edges: [],
      groups: [],
      label: 'Full workflow',
      nodes: [],
    });

    expect(created.id).toBe('workflow-3');
    expect(rows[2]).toEqual({
      edgeStyle: 'step',
      edges: [],
      groups: [],
      id: 'workflow-3',
      label: 'Full workflow',
      nodes: [],
    });
  });

  it('changes only the fields it is given', async () => {
    await workflowsApi.update('workflow-1', { label: 'Renamed' });
    await workflowsApi.setThumbnail('workflow-1', '/thumb.png', 'node-1');

    expect(rows[0]).toEqual({
      brandId: 'brand-1',
      id: 'workflow-1',
      label: 'Renamed',
      tags: ['a'],
      thumbnail: '/thumb.png',
      thumbnailNodeId: 'node-1',
    });
  });

  it('deletes the workflow', async () => {
    await workflowsApi.delete('workflow-1');

    expect(ids(rows)).toEqual(['workflow-2']);
  });

  it('duplicates into the same brand, or into the brand it is given', async () => {
    await workflowsApi.duplicate('workflow-1');
    await workflowsApi.duplicate('workflow-1', { brandId: 'brand-2' });
    await workflowsApi.duplicate('workflow-1', { brandId: null });

    expect(rows.slice(2)).toMatchObject([
      { brandId: 'brand-1', label: 'Launch reel (Copy)' },
      { brandId: 'brand-2', label: 'Launch reel (Copy)' },
      { brandId: null, label: 'Launch reel (Copy)' },
    ]);
  });

  it('offers workflows with an interface as subworkflows, never the open one', async () => {
    expect(ids(await workflowsApi.getReferencable())).toEqual(['workflow-2']);
    expect(await workflowsApi.getReferencable('workflow-2')).toEqual([]);
  });

  it('returns the interface of a valid reference and refuses a circular one', async () => {
    await expect(
      workflowsApi.validateReference('workflow-1', 'workflow-2'),
    ).resolves.toEqual({ inputs: [], outputs: ['video'] });
    await expect(
      workflowsApi.validateReference('workflow-1', 'workflow-1'),
    ).rejects.toThrow('Circular reference');
  });

  it('imports the workflow in an exported file', async () => {
    const file = { edges: [], name: 'From a file', nodes: [] };

    const imported = await workflowsApi.importFromFile(
      new File([JSON.stringify(file)], 'a.genfeed.json'),
    );

    expect(imported).toMatchObject({ id: 'workflow-3', label: 'From a file' });
  });

  it('downloads the export as a file named after the workflow', async () => {
    const downloads: Array<{ blob: Blob; name: string }> = [];
    let blob = new Blob();
    Object.assign(URL, {
      createObjectURL: (created: Blob) => {
        blob = created;
        return 'blob:export';
      },
      revokeObjectURL: () => {},
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push({ blob, name: this.download });
    });

    await workflowsApi.downloadAsFile('workflow-1');

    expect(downloads.map(({ name }) => name)).toEqual([
      'launch-reel.genfeed.json',
    ]);
    const saved = JSON.parse(await downloads[0].blob.text()) as WorkflowExport;
    expect(saved.name).toBe('Launch reel');
    expect(document.querySelector('a')).toBeNull();
  });

  it('gives up a request whose caller has left, wherever the signal is passed', async () => {
    const signal = AbortSignal.abort();
    const draft: Pick<WorkflowData, 'edges' | 'label' | 'nodes'> = {
      edges: [],
      label: 'Late',
      nodes: [],
    };
    const answers = await Promise.allSettled([
      workflowsApi.getAll(undefined, signal),
      workflowsApi.getById('workflow-1', signal),
      workflowsApi.create(draft, signal),
      workflowsApi.update('workflow-1', { label: 'Late' }, signal),
      workflowsApi.delete('workflow-1', signal),
      workflowsApi.duplicate('workflow-1', signal),
      workflowsApi.duplicate('workflow-1', { brandId: 'brand-2' }, signal),
    ]);

    for (const answered of answers) {
      expect(answered).toMatchObject({
        reason: { name: 'AbortError' },
        status: 'rejected',
      });
    }
    expect(ids(rows)).toEqual(['workflow-1', 'workflow-2']);
    expect(rows[0].label).toBe('Launch reel');
  });
});
