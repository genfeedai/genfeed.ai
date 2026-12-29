import type { AdMultiplierRunsService } from '@api/collections/content-runs/services/ad-multiplier-runs.service';
import type { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import {
  AgentAdVersionsToolHandler,
  isAgentAdVersionsTool,
} from '@api/services/agent-orchestrator/tools/agent-ad-versions-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { getToolByName } from '@genfeedai/actions';
import type { AdMultiplierRun } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const HASH = 'a'.repeat(64);
const REQUEST_ID = '4f5a8d1e-6b1c-4a52-9c1c-0d6f5b1f2a10';
const VERSION_ID = '4f5a8d1e-6b1c-4a52-9c1c-0d6f5b1f2a11';
const ctx = {
  organizationId: 'org-1',
  userId: 'user-1',
} as ToolExecutionContext;
const selection = {
  avatars: [{ imageId: 'maya', voiceId: 'maya-voice' }],
  hasOriginalPerson: true,
  languages: ['es' as const],
  sourceVideoId: 'winner',
};

function buildRun(overrides: Partial<AdMultiplierRun> = {}): AdMultiplierRun {
  const version = {
    billing: 'settled' as const,
    billingMode: 'platform' as const,
    credits: 41,
    isKept: false,
    kind: 'translation' as const,
    updatedAt: '2026-12-28T10:00:00.000Z',
  };
  return {
    id: 'run-1',
    organizationId: 'org-1',
    brandId: 'brand-1',
    createdAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:00:00.000Z',
    model: null,
    selection: { ...selection, changes: [] },
    versions: [
      {
        ...version,
        assetId: 'video-es',
        id: VERSION_ID,
        language: 'es',
        lookId: 'original',
        state: 'ready',
      },
      {
        ...version,
        billing: 'reserved',
        id: '4f5a8d1e-6b1c-4a52-9c1c-0d6f5b1f2a12',
        language: 'es',
        lookId: 'maya',
        state: 'pending',
      },
    ],
    ...overrides,
  };
}

function setup() {
  const runs = {
    advance: vi.fn(async () => buildRun()),
    keep: vi.fn(async () => buildRun()),
    list: vi.fn(async () => [buildRun()]),
    quote: vi.fn(async () => ({ inputHash: HASH, total: 366 })),
    retry: vi.fn(async () => buildRun()),
    start: vi.fn(async () => buildRun()),
  };
  const assertAccess = vi.fn(async () => undefined);
  const handler = new AgentAdVersionsToolHandler(
    runs as unknown as AdMultiplierRunsService,
    { assertAccess } as unknown as OrganizationModuleAccessService,
  );
  const call = (name: string, params: Record<string, unknown>) =>
    handler.execute(name, { brandId: 'brand-1', ...params }, ctx);
  return { assertAccess, call, runs };
}

describe('ad versions tools', () => {
  it.each(['ad_versions', 'start_ad_versions'])(
    'offers %s to chat and MCP',
    (name) => {
      expect(isAgentAdVersionsTool(name)).toBe(true);
      expect(getToolByName(name)).toMatchObject({
        mutationPolicy: 'direct',
        surfaces: { agent: true, mcp: true },
      });
    },
  );

  it('prices the paid tool from the free quote', () => {
    expect(getToolByName('start_ad_versions')).toMatchObject({
      creditPricing: { mode: 'quote', quoteTool: 'ad_versions' },
    });
  });

  it('starts exactly the selection that was quoted', async () => {
    const { call, runs } = setup();

    const quoted = await call('ad_versions', { action: 'quote', selection });
    await call('start_ad_versions', {
      action: 'start',
      clientRequestId: REQUEST_ID,
      inputHash: quoted.data?.inputHash,
      selection,
    });

    expect(runs.quote).toHaveBeenCalledWith('org-1', 'brand-1', {
      ...selection,
      changes: [],
    });
    expect(runs.start).toHaveBeenCalledWith('org-1', 'brand-1', 'user-1', {
      clientRequestId: REQUEST_ID,
      inputHash: HASH,
      selection: { ...selection, changes: [] },
    });
  });

  it('shows each version with its person, language, state and asset', async () => {
    const { call } = setup();

    const { data } = await call('ad_versions', {
      action: 'get',
      runId: 'run-1',
    });

    expect(data).toMatchObject({
      isFinished: false,
      runId: 'run-1',
      sourceVideoId: 'winner',
      versions: [
        {
          assetId: 'video-es',
          avatarImageId: null,
          id: VERSION_ID,
          language: 'es',
          state: 'ready',
          voiceId: null,
        },
        {
          assetId: null,
          avatarImageId: 'maya',
          state: 'pending',
          voiceId: 'maya-voice',
        },
      ],
    });
  });

  it('retries one version at the accepted price', async () => {
    const { call, runs } = setup();

    await call('start_ad_versions', {
      action: 'retry',
      credits: 41,
      runId: 'run-1',
      versionId: VERSION_ID,
    });

    expect(runs.retry).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'run-1',
      VERSION_ID,
      'user-1',
      { credits: 41 },
    );
  });

  it('never spends through the free tool', async () => {
    const { call, runs } = setup();

    for (const action of ['start', 'retry']) {
      const result = await call('ad_versions', {
        action,
        clientRequestId: REQUEST_ID,
        credits: 41,
        inputHash: HASH,
        runId: 'run-1',
        selection,
        versionId: VERSION_ID,
      });
      expect(result.success).toBe(false);
    }

    expect(runs.start).not.toHaveBeenCalled();
    expect(runs.retry).not.toHaveBeenCalled();
  });

  it.each([
    ['no accepted price', { action: 'start', clientRequestId: REQUEST_ID }],
    ['no request id', { action: 'start', inputHash: HASH }],
  ])('refuses a start with %s', async (_reason, params) => {
    const { call, runs } = setup();

    const result = await call('start_ad_versions', { ...params, selection });

    expect(result.success).toBe(false);
    expect(runs.start).not.toHaveBeenCalled();
  });

  it('does nothing while Playground is switched off', async () => {
    const { assertAccess, call, runs } = setup();
    assertAccess.mockRejectedValue(new ForbiddenException('Not available'));

    const result = await call('start_ad_versions', {
      action: 'start',
      clientRequestId: REQUEST_ID,
      inputHash: HASH,
      selection,
    });

    expect(result).toMatchObject({ error: 'Not available', success: false });
    expect(runs.start).not.toHaveBeenCalled();
  });

  it('tells the agent why a start was refused', async () => {
    const { call, runs } = setup();
    runs.start.mockRejectedValue(
      new ConflictException('The video or the price changed.'),
    );

    const result = await call('start_ad_versions', {
      action: 'start',
      clientRequestId: REQUEST_ID,
      inputHash: HASH,
      selection,
    });

    expect(result).toMatchObject({
      error: 'The video or the price changed.',
      success: false,
    });
  });
});
