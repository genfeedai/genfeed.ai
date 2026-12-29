import {
  hasBestQualityIntent,
  resolveAgentVideoPriority,
} from '@api/services/agent-orchestrator/tools/agent-video-priority.util';
import { RouterPriority } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

type PriorityContext = Parameters<typeof resolveAgentVideoPriority>[0];

describe('resolveAgentVideoPriority', () => {
  it('routes on balanced by default, like Studio Auto', () => {
    expect(resolveAgentVideoPriority({})).toBe(RouterPriority.BALANCED);
  });

  it('ignores the saved account priority outside a strategy', () => {
    expect(
      resolveAgentVideoPriority({ generationPriority: RouterPriority.QUALITY }),
    ).toBe(RouterPriority.BALANCED);
  });

  it('routes on quality when the user asked for the best quality', () => {
    expect(resolveAgentVideoPriority({ isBestQualityRequested: true })).toBe(
      RouterPriority.QUALITY,
    );
  });

  it("keeps a strategy's priority", () => {
    expect(
      resolveAgentVideoPriority({
        generationPriority: RouterPriority.COST,
        strategyId: 'strategy-1',
      }),
    ).toBe(RouterPriority.COST);
  });

  it('keeps the priority picked for the turn over everything else', () => {
    const ctx: PriorityContext = {
      generationPriority: RouterPriority.QUALITY,
      generationSettings: {
        aspectRatio: '9:16',
        prioritize: RouterPriority.SPEED,
      },
      isBestQualityRequested: true,
      strategyId: 'strategy-1',
    };
    expect(resolveAgentVideoPriority(ctx)).toBe(RouterPriority.SPEED);
  });
});

describe('hasBestQualityIntent', () => {
  it.each([
    'Make it the best quality you can',
    'highest-quality render please',
    'top quality reel of the launch',
    'use maximum quality',
    'best possible quality',
  ])('detects "%s"', (message) => {
    expect(hasBestQualityIntent(message)).toBe(true);
  });

  it.each([
    'a quick draft of the launch',
    'quality time with the team',
    'a high quality product shot',
    '',
    null,
    undefined,
  ])('ignores %j', (message) => {
    expect(hasBestQualityIntent(message)).toBe(false);
  });
});
