import { AUTOMATION_CHILD_WORKFLOWS } from '@api/collections/workflows/services/automation-workflow-definitions';
import { listInstallableSystemWorkflowCatalog } from '@api/collections/workflows/system-workflow-catalog';
import { AD_SYNC_CHILD_WORKFLOWS } from '@api/collections/workflows/templates/ad-automation-workflows.template';
import {
  ANALYTICS_COLLECTION_CHILD_WORKFLOWS,
  ANALYTICS_GENERIC_CHILD_WORKFLOWS,
} from '@api/collections/workflows/templates/analytics-sync-workflows.template';
import {
  assessWorkflowPublishing,
  type PublishingGraph,
} from '@api/collections/workflows/utils/workflow-publishing.util';
import { describe, expect, it } from 'vitest';

const children = new Map<string, PublishingGraph>(
  [
    ...AD_SYNC_CHILD_WORKFLOWS,
    ...ANALYTICS_COLLECTION_CHILD_WORKFLOWS,
    ...ANALYTICS_GENERIC_CHILD_WORKFLOWS,
    ...AUTOMATION_CHILD_WORKFLOWS,
  ].map((child) => [child.canonicalId, child.definition]),
);
const catalog = listInstallableSystemWorkflowCatalog();
// A run resolves every system workflow, the one being read included.
const resolveChild = async (workflowId: string) =>
  children.get(workflowId) ??
  catalog.find((entry) => entry.canonicalId === workflowId);

describe('assessWorkflowPublishing over the installable catalog', () => {
  const scheduled = catalog.filter(
    (entry) => entry.isScheduleEnabled && entry.schedule,
  );

  it('needs no approval only for entries that read and keep records', async () => {
    const quiet: string[] = [];
    for (const entry of scheduled) {
      const { isPublishing } = await assessWorkflowPublishing(
        entry,
        resolveChild,
      );
      if (!isPublishing) quiet.push(entry.canonicalId);
    }

    expect(quiet.sort()).toMatchInlineSnapshot(`
      [
        "ad-sync-google",
        "ad-sync-meta",
        "ad-sync-tiktok",
        "analytics-facebook-sync",
        "analytics-social-sync",
        "analytics-sync",
        "analytics-threads-sync",
        "analytics-twitter-sync",
        "content-learning.reconcile",
        "content-learning.retention",
        "paid-creative-research-ingestion",
        "restream-chat-context-ingest",
        "youtube-analytics-sync",
      ]
    `);
  });
});

describe('assessWorkflowPublishing', () => {
  const graph = (parameters: object, extra: object = {}) => ({
    edges: [],
    nodes: [
      {
        data: { config: { actionId: 'imageGen', parameters } },
        id: 'step',
        position: { x: 0, y: 0 },
        type: 'genfeedAction',
        ...extra,
      },
    ],
  });
  const fingerprint = async (value: PublishingGraph) =>
    (await assessWorkflowPublishing(value, resolveChild)).fingerprint;

  it('reads the open-world mark of a text step from the model it is set to', async () => {
    const isOpen = async (model: object, inputVariableKeys: string[] = []) =>
      (
        await assessWorkflowPublishing(
          {
            nodes: [
              {
                data: {
                  config: { actionId: 'llm', ...model },
                  inputVariableKeys,
                },
                id: 'step',
                type: 'genfeedAction',
              },
            ],
          },
          resolveChild,
          { inputValues: { model: 'openai/gpt-6-luna:online' } },
        )
      ).isOpenWorld;

    expect(await isOpen({})).toBe(false);
    expect(await isOpen({ model: 'openai/gpt-6-luna' })).toBe(false);
    expect(await isOpen({ model: 'openai/gpt-6-luna:online' })).toBe(true);
    expect(await isOpen({ model: 'openai/gpt-6-luna' }, ['model'])).toBe(true);
  });

  it('keeps its fingerprint when a step only moves', async () => {
    await expect(
      fingerprint(graph({ prompt: 'a' }, { position: { x: 9, y: 9 } })),
    ).resolves.toBe(await fingerprint(graph({ prompt: 'a' })));
  });

  it('changes its fingerprint with a setting or the brand', async () => {
    const original = await fingerprint(graph({ prompt: 'a' }));

    await expect(fingerprint(graph({ prompt: 'b' }))).resolves.not.toBe(
      original,
    );
    await expect(
      fingerprint({ ...graph({ prompt: 'a' }), brandId: 'brand-2' }),
    ).resolves.not.toBe(original);
  });

  it('treats a child chosen by a connection as publishing', async () => {
    const assessment = await assessWorkflowPublishing(
      {
        edges: [
          { source: 'a', target: 'step', targetHandle: 'childWorkflowId' },
        ],
        nodes: [
          {
            data: {
              config: {
                actionId: 'workflow.run-child',
                parameters: { childWorkflowId: 'ads.google.sync-credential' },
              },
            },
            id: 'step',
            type: 'genfeedAction',
          },
        ],
      },
      resolveChild,
    );

    expect(assessment.isPublishing).toBe(true);
  });
});

describe('assessWorkflowPublishing destinations of a run', () => {
  const action = (id: string, actionId: string, config: object = {}) => ({
    data: { config: { actionId, ...config } },
    id,
    type: 'genfeedAction',
  });
  const publish = (parameters: object, id = 'publish') =>
    action(id, 'publish', { parameters });

  it('names each platform and brand a publish step posts to', async () => {
    const assessment = await assessWorkflowPublishing(
      {
        brandId: 'workflow-brand',
        edges: [
          { source: 'brand', target: 'connected', targetHandle: 'brand' },
          { source: 'input', target: 'typed', targetHandle: 'brand' },
        ],
        nodes: [
          action('brand', 'brandContext'),
          {
            data: { config: { inputName: 'brandId' } },
            id: 'input',
            type: 'workflowInput',
          },
          publish({ platforms: ['Twitter'] }, 'connected'),
          publish({ platforms: ['linkedin'] }, 'typed'),
          publish({ brandId: 'step-brand', platforms: ['tiktok'] }, 'set'),
        ],
      },
      resolveChild,
      { inputValues: { brandId: 'input-brand' } },
    );

    expect(assessment.areDestinationsKnown).toBe(true);
    expect(assessment.destinations).toEqual([
      { brandId: 'workflow-brand', platform: 'twitter' },
      { brandId: 'input-brand', platform: 'linkedin' },
      { brandId: 'step-brand', platform: 'tiktok' },
    ]);
  });

  it('reads the platforms this run sets through a workflow input', async () => {
    const graph = {
      inputVariables: [{ defaultValue: ['twitter'], key: 'platforms' }],
      nodes: [
        {
          ...publish({}),
          data: {
            config: { actionId: 'publish' },
            inputVariableKeys: ['platforms'],
          },
        },
      ],
    };
    const platforms = async (inputValues?: Record<string, unknown>) =>
      (
        await assessWorkflowPublishing(graph, resolveChild, { inputValues })
      ).destinations.map(({ platform }) => platform);

    await expect(platforms()).resolves.toEqual(['twitter']);
    await expect(platforms({ platforms: ['youtube'] })).resolves.toEqual([
      'youtube',
    ]);
  });

  it.each([
    ['another step sends', { nodes: [action('mail', 'sendEmail')] }],
    ['a publish step names no platform', { nodes: [publish({})] }],
    [
      'the platforms are wired from a step',
      {
        edges: [{ source: 'a', target: 'publish', targetHandle: 'platforms' }],
        nodes: [publish({ platforms: ['twitter'] })],
      },
    ],
  ])(
    'does not claim to list every destination when %s',
    async (_why, graph) => {
      const assessment = await assessWorkflowPublishing(graph, resolveChild);

      expect(assessment).toMatchObject({
        areDestinationsKnown: false,
        isPublishing: true,
      });
    },
  );

  it.each([
    ['a publish step', publish({ platforms: ['twitter'] }), true, false],
    [
      'an action nobody classified',
      {
        data: { config: { actionId: 'no.such.action' } },
        id: 'step',
        type: 'genfeedAction',
      },
      true,
      true,
    ],
    [
      'a child that cannot be read',
      {
        data: {
          config: {
            actionId: 'workflow.run-child',
            parameters: { childWorkflowId: 'missing' },
          },
        },
        id: 'step',
        type: 'genfeedAction',
      },
      true,
      true,
    ],
  ])(
    'tells a finding from a guess for %s',
    async (_what, node, isPublishing, isUndetermined) => {
      await expect(
        assessWorkflowPublishing({ edges: [], nodes: [node] }, resolveChild),
      ).resolves.toMatchObject({ isPublishing, isUndetermined });
    },
  );

  it('judges only the steps a partial run executes', async () => {
    const graph = {
      nodes: [action('draft', 'imageGen'), publish({ platforms: ['x'] })],
    };

    const partial = await assessWorkflowPublishing(graph, resolveChild, {
      selectedNodeIds: ['draft'],
    });

    expect(partial.isPublishing).toBe(false);
    expect(partial.destinations).toEqual([]);
    expect(partial.fingerprint).toBe(
      (await assessWorkflowPublishing(graph, resolveChild)).fingerprint,
    );
  });
});
