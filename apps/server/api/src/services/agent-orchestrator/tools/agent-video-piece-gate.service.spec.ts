import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  AgentVideoPieceGateService,
  VIDEO_PIECE_REFUSAL,
  VIDEO_PIECE_WINDOW_SECONDS,
} from '@api/services/agent-orchestrator/tools/agent-video-piece-gate.service';
import { describe, expect, it, vi } from 'vitest';

const ctx = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  threadId: 'thread-1',
  userId: 'user-1',
} as unknown as ToolExecutionContext;

const NOW = Date.parse('2026-12-10T12:00:00.000Z');

function build(options?: {
  clips?: number | null;
  canPlan?: boolean;
  runs?: Array<{ approvalState: string; updatedAt: string }>;
  listFails?: boolean;
}) {
  const cache = {
    generateKey: (namespace: string, ...parts: string[]) =>
      `${namespace}:${parts.join(':')}`,
    get: vi.fn().mockResolvedValue(options?.clips ?? null),
    incrWithExpire: vi.fn().mockResolvedValue(1),
  };
  const runs = {
    list: options?.listFails
      ? vi.fn().mockRejectedValue(new Error('db down'))
      : vi.fn().mockResolvedValue(options?.runs ?? []),
  };
  const moduleAccess = {
    canStartWork: vi.fn().mockResolvedValue(options?.canPlan ?? true),
  };
  const logger = { warn: vi.fn() };
  const gate = new AgentVideoPieceGateService(
    cache as never,
    runs as never,
    moduleAccess as never,
    logger as never,
  );
  return { cache, gate, logger, moduleAccess, runs };
}

describe('AgentVideoPieceGateService', () => {
  it('lets the first edit of a source through and counts it under that source', async () => {
    const { cache, gate } = build();
    const edit = { sourceVideoId: 'original', prompt: 'Change the outfit' };

    expect(await gate.refusal(edit, ctx)).toBeNull();
    await gate.record(edit, ctx);

    expect(cache.get).toHaveBeenCalledWith(
      'agent-video-piece:org-1:brand-1:thread-1:edit:original',
    );
    expect(cache.incrWithExpire).toHaveBeenCalledWith(
      'agent-video-piece:org-1:brand-1:thread-1:edit:original',
      VIDEO_PIECE_WINDOW_SECONDS,
    );
  });

  it('refuses a further edit of the same source with no approved plan', async () => {
    const { gate } = build({ clips: 1 });

    expect(
      await gate.refusal({ sourceVideoId: 'original', prompt: 'again' }, ctx),
    ).toEqual({ creditsUsed: 0, error: VIDEO_PIECE_REFUSAL, success: false });
  });

  it('counts a clip and an edit of a different source in separate pieces', async () => {
    const { cache, gate } = build();

    await gate.refusal({ prompt: 'a clip' }, ctx);
    await gate.refusal({ sourceVideoId: 'one', prompt: 'edit' }, ctx);
    await gate.refusal({ sourceVideoId: 'two', prompt: 'edit' }, ctx);

    expect(cache.get.mock.calls.map(([key]) => key)).toEqual([
      'agent-video-piece:org-1:brand-1:thread-1',
      'agent-video-piece:org-1:brand-1:thread-1:edit:one',
      'agent-video-piece:org-1:brand-1:thread-1:edit:two',
    ]);
  });

  it('lets the first clip through and counts it', async () => {
    const { cache, gate } = build();

    expect(await gate.refusal({ prompt: 'a' }, ctx)).toBeNull();
    await gate.record({ prompt: 'a' }, ctx);

    expect(cache.incrWithExpire).toHaveBeenCalledWith(
      'agent-video-piece:org-1:brand-1:thread-1',
      VIDEO_PIECE_WINDOW_SECONDS,
    );
  });

  it('refuses a further clip with no approved plan and points to plan_video', async () => {
    const { gate } = build({ clips: 1 });

    const result = await gate.refusal({ prompt: 'b' }, ctx);

    expect(result).toEqual({
      creditsUsed: 0,
      error: VIDEO_PIECE_REFUSAL,
      success: false,
    });
    expect(VIDEO_PIECE_REFUSAL).toContain('generate_media(action=plan_video)');
  });

  it('lets a separate video through, and counts it', async () => {
    const { cache, gate } = build({ clips: 1 });
    const separate = { isSeparateVideo: true, prompt: 'another brand film' };

    expect(await gate.refusal(separate, ctx)).toBeNull();
    await gate.record(separate, ctx);

    expect(cache.incrWithExpire).toHaveBeenCalledWith(
      'agent-video-piece:org-1:brand-1:thread-1',
      VIDEO_PIECE_WINDOW_SECONDS,
    );
    expect((await gate.refusal({ prompt: 'its next clip' }, ctx))?.error).toBe(
      VIDEO_PIECE_REFUSAL,
    );
    expect(VIDEO_PIECE_REFUSAL).toContain('isSeparateVideo');
  });

  it('lets a further clip through once a plan is approved', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const { gate } = build({
        clips: 2,
        runs: [
          { approvalState: 'draft', updatedAt: new Date(NOW).toISOString() },
          { approvalState: 'approved', updatedAt: new Date(NOW).toISOString() },
        ],
      });

      expect(await gate.refusal({ prompt: 'c' }, ctx)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not count a plan approved more than a day ago, or a draft plan', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const { gate } = build({
        clips: 1,
        runs: [
          {
            approvalState: 'approved',
            updatedAt: new Date(NOW - 25 * 60 * 60 * 1000).toISOString(),
          },
          { approvalState: 'draft', updatedAt: new Date(NOW).toISOString() },
        ],
      });

      expect((await gate.refusal({ prompt: 'c' }, ctx))?.success).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the versions of a brief alone', async () => {
    const { cache, gate } = build({ clips: 3 });

    expect(await gate.refusal({ briefId: 'brief_ab12' }, ctx)).toBeNull();
    await gate.record({ briefId: 'brief_ab12' }, ctx);

    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.incrWithExpire).not.toHaveBeenCalled();
  });

  it('does not gate workflow, strategy or proactive runs', async () => {
    const { gate } = build({ clips: 5 });

    for (const system of [
      { runId: 'run-1' },
      { strategyId: 'strategy-1' },
      { isProactive: true },
    ]) {
      expect(
        await gate.refusal({ prompt: 'd' }, { ...ctx, ...system }),
      ).toBeNull();
    }
  });

  it('keeps one piece per conversation, brand and member', async () => {
    const { cache, gate } = build({ clips: 1 });

    await gate.refusal({ brandId: 'brand-2' }, ctx);
    await gate.refusal({ prompt: 'x' }, { ...ctx, threadId: undefined });

    expect(cache.get).toHaveBeenNthCalledWith(
      1,
      'agent-video-piece:org-1:brand-2:thread-1',
    );
    expect(cache.get).toHaveBeenNthCalledWith(
      2,
      'agent-video-piece:org-1:brand-1:user-1',
    );
  });

  it('does not point an organization without storyboards to plan_video', async () => {
    const { gate, moduleAccess } = build({ canPlan: false, clips: 1 });

    expect(await gate.refusal({ prompt: 'e' }, ctx)).toBeNull();
    expect(moduleAccess.canStartWork).toHaveBeenCalledWith(
      'org-1',
      'storyboard',
    );
  });

  it('refuses, and logs, when the shot plans cannot be read', async () => {
    const { gate, logger } = build({ clips: 1, listFails: true });

    expect((await gate.refusal({ prompt: 'f' }, ctx))?.success).toBe(false);
    expect(logger.warn).toHaveBeenCalled();
  });
});
