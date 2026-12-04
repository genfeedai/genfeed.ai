import { withWritingRulesHint } from '@api/services/agent-orchestrator/constants/writing-rules-hint.constant';
import { describe, expect, it } from 'vitest';

describe('withWritingRulesHint', () => {
  it.each([[{ brands: [{ id: 'brand-1' }] }], [{ brand: { id: 'brand-1' } }]])(
    'tells the caller how to read the writing rules after %j',
    (data) => {
      const result = withWritingRulesHint({
        creditsUsed: 0,
        data,
        success: true,
      });

      expect(result.data).toMatchObject({
        ...data,
        writingRulesHint: expect.stringContaining('writing rules'),
      });
    },
  );

  it('adds nothing when no brand was found or the read failed', () => {
    expect(
      withWritingRulesHint({
        creditsUsed: 0,
        data: { brands: [] },
        success: true,
      }).data,
    ).toEqual({ brands: [] });
    expect(
      withWritingRulesHint({ creditsUsed: 0, error: 'no', success: false }),
    ).toEqual({ creditsUsed: 0, error: 'no', success: false });
  });
});
