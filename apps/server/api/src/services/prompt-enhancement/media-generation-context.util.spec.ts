import {
  buildImageGenerationContext,
  buildVideoGenerationContext,
} from '@api/services/prompt-enhancement/media-generation-context.util';
import { describe, expect, it } from 'vitest';

describe('buildVideoGenerationContext', () => {
  it('treats the first reference as the start frame and the rest as references', () => {
    expect(
      buildVideoGenerationContext({
        duration: 5,
        endFrame: 'end-1',
        height: 1920,
        references: ['a', 'b', 'c'],
        videoReferences: ['v1'],
        width: 1080,
      }),
    ).toEqual({
      aspectRatio: '9:16',
      durationSeconds: 5,
      hasEndFrame: true,
      hasStartFrame: true,
      referenceVideoCount: 1,
      references: [
        { role: 'a reference image' },
        { role: 'a reference image' },
      ],
    });
  });

  it('sends identity references as references, never as a start frame', () => {
    expect(
      buildVideoGenerationContext({
        referenceUse: 'identity',
        references: ['a'],
      }),
    ).toEqual({ references: [{ role: 'a character or style reference' }] });
  });

  it('is empty for a text-only request', () => {
    expect(buildVideoGenerationContext({})).toEqual({});
  });
});

describe('buildImageGenerationContext', () => {
  it('lists the references and the aspect ratio', () => {
    expect(
      buildImageGenerationContext({ aspectRatio: ' 1:1 ', references: ['a'] }),
    ).toEqual({
      aspectRatio: '1:1',
      references: [{ role: 'a reference image' }],
    });
    expect(buildImageGenerationContext({})).toEqual({});
  });
});
