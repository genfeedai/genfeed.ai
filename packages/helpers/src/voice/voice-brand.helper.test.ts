import { describe, expect, it } from 'vitest';
import { isSharedVoice, isVoiceOfBrand } from './voice-brand.helper';

describe('voice brands', () => {
  it('counts only an imported voice without a brand as shared', () => {
    expect(isSharedVoice({ voiceSource: 'imported' })).toBe(true);
    expect(isSharedVoice({ brandId: 'brand-1', voiceSource: 'imported' })).toBe(
      false,
    );
    expect(isSharedVoice({ voiceSource: 'catalog' })).toBe(false);
  });

  it('offers a brand its own voices and the shared ones', () => {
    const offered = [
      { brandId: 'brand-1', voiceSource: 'imported' },
      { brandId: 'brand-2', voiceSource: 'imported' },
      { voiceSource: 'imported' },
      { voiceSource: 'catalog' },
    ].map((voice) => isVoiceOfBrand(voice, 'brand-1'));

    expect(offered).toEqual([true, false, true, false]);
  });
});
