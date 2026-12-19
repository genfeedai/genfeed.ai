import { resolveGenerationResultText } from '@genfeedai/agent/utils/generation-result-text.util';
import { describe, expect, it } from 'vitest';

describe('resolveGenerationResultText', () => {
  it.each([
    [
      'generating',
      'Identity video generating',
      'Avatar video is generating: "Hi"',
    ],
    ['generated', 'Identity video generated', 'Avatar video generated: "Hi"'],
    [
      'failed',
      'Identity video generation failed',
      'Avatar video failed to generate: "Hi"',
    ],
  ] as const)(
    'words an identity video that is %s',
    (state, title, description) => {
      expect(
        resolveGenerationResultText(
          {
            assetKind: 'video',
            description: 'Avatar video generating: "Hi"',
            title: 'Identity video generating',
          },
          state,
        ),
      ).toEqual({ description, title });
    },
  );

  it('words an identity video made from saved narration', () => {
    expect(
      resolveGenerationResultText(
        {
          assetKind: 'video',
          description: 'Generating an avatar video with saved narration.',
          title: 'Identity video generating',
        },
        'generated',
      ).description,
    ).toBe('Avatar video generated with saved narration.');
  });

  it('leaves the prompt and custom text alone', () => {
    expect(
      resolveGenerationResultText(
        {
          assetKind: 'image',
          description:
            'Image is generating from: "Image is generating from: "x""',
          title: 'Image generating station poster',
        },
        'generated',
      ),
    ).toEqual({
      description: 'Image generated from: "Image is generating from: "x""',
      title: 'Image generating station poster',
    });
  });
});
