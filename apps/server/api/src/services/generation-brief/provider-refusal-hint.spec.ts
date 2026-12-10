import { withProviderRefusalHint } from '@api/services/generation-brief/provider-refusal-hint';
import { describe, expect, it } from 'vitest';

describe('withProviderRefusalHint', () => {
  it('tells the caller how to get past the real-person filter', () => {
    const result = withProviderRefusalHint(
      'E005: the input image may contain real person',
    );

    expect(result).toContain('may contain real person');
    expect(result).toContain('drawn or stylised face');
    expect(result).toContain('Kling 4.0');
  });

  it('adds the fix once', () => {
    const once = withProviderRefusalHint('input may contain real person');
    expect(withProviderRefusalHint(once)).toBe(once);
  });

  it('leaves any other error as it is', () => {
    expect(withProviderRefusalHint('Generation failed')).toBe(
      'Generation failed',
    );
  });
});
