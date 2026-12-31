import { organizationIssuerLookup } from '@api/authorization/brand-access/actor-api-key.fixture';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import {
  assertWorkflowGenerationActorAdmission,
  hasStoredWorkflowGenerationBrandSource,
} from '@api/collections/workflows/utils/workflow-generation-actor-admission.util';
import type { WorkflowAdmissionAvailableSourceV1 } from '@api/collections/workflows/workflow-generation-admission.interface';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

function fixture() {
  const source: WorkflowAdmissionAvailableSourceV1 = {
    version: 1,
    state: 'available',
    preparationVersion: 1,
    requestHash: 'a'.repeat(64),
    sourceHash: 'b'.repeat(64),
    workflowId: 'workflow',
    workflowVersionId: 'version',
    workflowVersionContentHash: `sha256:v1:${'c'.repeat(64)}`,
    trigger: { type: 'manual', platform: 'web', data: {} },
    selection: { mode: 'full', respectLocks: false },
    initialNodeOutputs: {},
    initiallyCompletedNodeIds: [],
    organizationId: 'org',
    actorUserId: 'actor',
    apiKeyId: 'key',
    actorScopes: ['videos:create'],
    brandId: 'brand',
    selectedNodeIds: ['video'],
    workflow: {
      id: 'workflow',
      versionId: 'version',
      organizationId: 'org',
      userId: 'actor',
      brandId: 'brand',
      edges: [],
      lockedNodeIds: [],
      nodes: [
        {
          id: 'video',
          label: 'Video',
          inputs: [],
          type: 'genfeedAction',
          config: { actionId: 'videoGen', parameters: { brandId: 'brand' } },
        },
      ],
    },
  };
  const access = { assert: vi.fn().mockResolvedValue(undefined) };
  const findKey = vi.fn().mockResolvedValue({ scopes: ['videos:create'] });
  const prisma = {
    organization: { findFirst: organizationIssuerLookup(findKey, 'org') },
  };
  return {
    source,
    access,
    findKey,
    prisma,
    run: () =>
      assertWorkflowGenerationActorAdmission(
        access as unknown as BrandAccessService,
        source,
        asPrismaService(prisma),
      ),
  };
}
describe('workflow generation actor boundary', () => {
  it('refreshes the exact actor key and destination brand grant', async () => {
    const f = fixture();
    await f.run();
    expect(f.findKey).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          apiKeys: {
            some: expect.objectContaining({
              id: 'key',
              userId: 'actor',
              isRevoked: false,
            }),
          },
        },
      }),
    );
    expect(f.access.assert).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKeyId: 'key',
        userId: 'actor',
        organizationId: 'org',
      }),
      'brand',
    );
  });
  it.each([
    ['a Desktop sign-in', 'desktop-session', true],
    ['an ordinary key', 'custom', false],
  ])(
    'for %s issued by another organization of its owner, admits: %s',
    async (_name, kind, isAdmitted) => {
      const f = fixture();
      f.findKey.mockResolvedValue({
        issuedOrganizationId: 'org-home',
        metadata: { kind },
        scopes: ['videos:create'],
      });
      if (isAdmitted) {
        await f.run();
        expect(f.access.assert).toHaveBeenCalled();
      } else {
        await expect(f.run()).rejects.toThrow('key permission');
      }
    },
  );
  it.each(['revoked', 'reduced', 'missing-snapshot', 'newly-widened'])(
    'denies %s before media preparation',
    async (kind) => {
      const f = fixture();
      if (kind === 'revoked') f.findKey.mockResolvedValue(null as never);
      if (kind === 'reduced')
        f.findKey.mockResolvedValue({
          scopes: ['videos:read'],
        });
      if (kind === 'missing-snapshot' || kind === 'newly-widened')
        f.source.actorScopes = [];
      await expect(f.run()).rejects.toThrow('key permission');
      expect(f.access.assert).not.toHaveBeenCalled();
    },
  );
  it.each(['motionControl', 'orbitBlockout'])(
    'guards a %s node with the videos:create key scope and the brand grant',
    async (actionId) => {
      const f = fixture();
      f.source.workflow.nodes[0].config = {
        actionId,
        parameters: { brandId: 'brand' },
      };
      f.findKey.mockResolvedValue({
        scopes: ['images:create'],
      });

      await expect(f.run()).rejects.toThrow('key permission');
      expect(f.access.assert).not.toHaveBeenCalled();

      f.findKey.mockResolvedValue({
        scopes: ['videos:create'],
      });
      await f.run();
      expect(f.access.assert).toHaveBeenCalledWith(
        expect.objectContaining({ apiKeyId: 'key' }),
        'brand',
      );
    },
  );
  it('denies a lost live brand grant', async () => {
    const f = fixture();
    f.access.assert.mockRejectedValue(new Error('Brand access denied'));
    await expect(f.run()).rejects.toThrow('Brand access denied');
  });
});

describe('hasStoredWorkflowGenerationBrandSource', () => {
  const imageNode = (parameters: Record<string, unknown>) => ({
    data: { config: { actionId: 'imageGen', parameters }, label: 'Image' },
    id: 'image',
    type: 'genfeedAction',
  });

  it('is false when neither the workflow nor any action node names a brand', () => {
    expect(
      hasStoredWorkflowGenerationBrandSource(null, {
        nodes: [imageNode({ prompt: 'a cat' })],
      }),
    ).toBe(false);
  });

  it('is true for a workflow brand, an action node brand or a source ingredient', () => {
    const graph = { nodes: [imageNode({ prompt: 'a cat' })] };
    expect(hasStoredWorkflowGenerationBrandSource('brand', graph)).toBe(true);
    expect(
      hasStoredWorkflowGenerationBrandSource(null, {
        nodes: [imageNode({ brandId: 'brand' })],
      }),
    ).toBe(true);
    expect(
      hasStoredWorkflowGenerationBrandSource(null, {
        nodes: [imageNode({ parentIngredientId: 'ingredient' })],
      }),
    ).toBe(true);
  });

  it('asks a brand for a song, which has no picture to take one from', () => {
    const song = {
      nodes: [
        {
          data: {
            config: { actionId: 'story.generate-song', parameters: {} },
            label: 'Sing',
          },
          id: 'sing',
          type: 'genfeedAction',
        },
      ],
    };
    expect(hasStoredWorkflowGenerationBrandSource(null, song)).toBe(false);
    expect(hasStoredWorkflowGenerationBrandSource('brand', song)).toBe(true);
  });

  it('leaves a graph without image or video generation to run time', () => {
    const digest = {
      nodes: [
        {
          data: { config: { actionId: 'trendDigest' }, label: 'Digest' },
          id: 'trend-digest',
          type: 'genfeedAction',
        },
        {
          data: { config: { actionId: 'sendEmail' }, label: 'Email' },
          id: 'send-email',
          type: 'genfeedAction',
        },
      ],
    };
    expect(hasStoredWorkflowGenerationBrandSource(null, digest)).toBe(true);
  });

  it('is null when the stored graph cannot be read', () => {
    expect(hasStoredWorkflowGenerationBrandSource(null, undefined)).toBeNull();
    expect(hasStoredWorkflowGenerationBrandSource(null, {})).toBeNull();
  });
});

describe('workflow generation brand requirement', () => {
  it('needs no brand for a workflow without image or video generation', async () => {
    const f = fixture();
    f.source.apiKeyId = undefined;
    f.source.brandId = null;
    f.source.workflow.brandId = undefined;
    f.source.workflow.nodes = [
      {
        id: 'send-email',
        label: 'Email',
        inputs: [],
        type: 'genfeedAction',
        config: { actionId: 'sendEmail' },
      },
    ];
    f.source.selectedNodeIds = ['send-email'];

    await expect(f.run()).resolves.toBeUndefined();
    expect(f.access.assert).not.toHaveBeenCalled();
  });

  it('still requires a brand when the workflow generates video', async () => {
    const f = fixture();
    f.source.apiKeyId = undefined;
    f.source.brandId = null;
    f.source.workflow.brandId = undefined;
    f.source.workflow.nodes = [
      {
        id: 'video',
        label: 'Video',
        inputs: [],
        type: 'genfeedAction',
        config: { actionId: 'videoGen' },
      },
    ];

    await expect(f.run()).rejects.toThrow(
      'Workflow generation brand is unavailable',
    );
  });
});
