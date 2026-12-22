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
const resolveChild = async (workflowId: string) => children.get(workflowId);

describe('assessWorkflowPublishing over the installable catalog', () => {
  const scheduled = listInstallableSystemWorkflowCatalog().filter(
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
        "ad-optimization",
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
