import {
  applyBrandVideoCaptionRules,
  buildCaptionBurnStyleFromConfig,
} from '@api/collections/workflows/utils/caption-burn-style.util';
import type { BrandVideoRulesV1 } from '@genfeedai/contracts/api-types/contracts/brand-video-rules.contract';
import { describe, expect, it } from 'vitest';

describe('buildCaptionBurnStyleFromConfig', () => {
  it('turns the template defaults (numeric size, dynamic style) into a style', () => {
    expect(
      buildCaptionBurnStyleFromConfig({
        fontColor: '#FFFFFF',
        fontSize: 64,
        position: 'bottom',
        style: 'dynamic',
      }),
    ).toEqual({
      fontColor: '#FFFFFF',
      fontSizeRatio: 64 / 1080,
      position: 'bottom',
      textCase: 'as-is',
    });
  });

  it('reads the named sizes', () => {
    expect(
      buildCaptionBurnStyleFromConfig({ fontSize: 'large' }),
    ).toMatchObject({
      fontSizeRatio: 0.075,
    });
    expect(
      buildCaptionBurnStyleFromConfig({ fontSize: 'small' }),
    ).toMatchObject({
      fontSizeRatio: 0.045,
    });
  });

  it('lets explicit options win over the preset', () => {
    expect(
      buildCaptionBurnStyleFromConfig({
        bottomAnchorRatio: 0.776,
        fontFamily: 'INTER_BOLD',
        fontSize: 52,
        style: 'tiktok',
        textCase: 'as-is',
      }),
    ).toMatchObject({
      bottomAnchorRatio: 0.776,
      fontFamily: 'INTER_BOLD',
      fontSizeRatio: 52 / 1080,
      textCase: 'as-is',
    });
  });

  it('takes a backing band from the youtube preset and a custom one', () => {
    expect(buildCaptionBurnStyleFromConfig({ style: 'youtube' })).toMatchObject(
      {
        backgroundColor: '#0D0D0D',
      },
    );
    expect(
      buildCaptionBurnStyleFromConfig({
        backgroundColor: '#E83B3B',
        backgroundOpacity: 0.5,
        style: 'youtube',
      }),
    ).toMatchObject({ backgroundColor: '#E83B3B', backgroundOpacity: 0.5 });
  });

  it('ignores values of the wrong type and unknown presets', () => {
    expect(
      buildCaptionBurnStyleFromConfig({
        fontSize: -4,
        position: 'sideways',
        style: 'nope',
        textCase: 7,
      }),
    ).toEqual({ fontSizeRatio: 0.058, textCase: 'as-is' });
  });

  it('reads the active word color and the words per phrase', () => {
    expect(
      buildCaptionBurnStyleFromConfig({
        activeWordColor: '#E83B3B',
        maxWordsPerGroup: 3,
      }),
    ).toMatchObject({ activeWordColor: '#E83B3B', maxWordsPerGroup: 3 });
  });
});

describe('applyBrandVideoCaptionRules', () => {
  it('applies brand karaoke rules and vertical 9:16 format overrides', () => {
    const rules: BrandVideoRulesV1 = {
      captions: {
        evidenceIds: [],
        maxWordsPerLine: 4,
        position: 'middle',
        style: 'karaoke',
      },
      formats: {
        vertical_9x16: {
          captions: {
            fontFamily: 'Space Grotesk',
            highlightColor: '#E83B3B',
            maxWordsPerLine: 3,
            yRatio: 0.61,
          },
        },
      },
      shotRules: [],
      thumbnailRules: [],
    };
    const merged = applyBrandVideoCaptionRules(
      { fontSizeRatio: 0.058 },
      rules,
      { fontFamily: 'INTER', primaryColor: '#111111' },
      'vertical_9x16',
    );
    expect(merged).toEqual({
      activeWordColor: '#E83B3B',
      bottomAnchorRatio: 0.61,
      fontFamily: 'Space Grotesk',
      fontSizeRatio: 0.058,
      maxWordsPerGroup: 3,
      position: 'center',
      textCase: 'upper',
    });
  });

  it('preserves explicit base overrides over brand defaults', () => {
    const merged = applyBrandVideoCaptionRules(
      { activeWordColor: '#00FF00', fontFamily: 'Anton', textCase: 'as-is' },
      {
        captions: {
          evidenceIds: [],
          highlightColor: '#E83B3B',
          position: 'bottom',
          style: 'karaoke',
        },
        shotRules: [],
        thumbnailRules: [],
      },
      { fontFamily: 'Space Grotesk', primaryColor: '#E83B3B' },
    );
    expect(merged.activeWordColor).toBe('#00FF00');
    expect(merged.fontFamily).toBe('Anton');
    expect(merged.textCase).toBe('as-is');
    expect(merged.position).toBe('bottom');
  });
});
