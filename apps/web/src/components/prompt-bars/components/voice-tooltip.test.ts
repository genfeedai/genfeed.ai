import { describe, expect, it } from 'vitest';
import { getVoiceTooltip } from '@/components/prompt-bars/components/voice-tooltip';

describe('getVoiceTooltip', () => {
  it('says the price before a recording starts', () => {
    expect(getVoiceTooltip(false, false)).toBe(
      'Voice input: 1 credit per 30 seconds, up to 30 minutes',
    );
  });
});
