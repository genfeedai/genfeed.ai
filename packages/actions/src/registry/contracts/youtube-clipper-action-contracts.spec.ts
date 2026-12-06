import { describe, expect, it } from 'vitest';
import { getYoutubeClipActionContract } from './youtube-clipper-action-contracts';

describe('public YouTube clipper action contracts', () => {
  it('declares the source duration cap on the analysis jobs a new session returns', () => {
    // The free-tool spend cap added maxSourceDurationSeconds to the job; the
    // closed output schema refused it and a new session answered 500.
    expect(
      getYoutubeClipActionContract('youtube.clipper.create-session')
        ?.outputSchema,
    ).toMatchObject({
      properties: {
        analysisJobs: {
          items: {
            properties: { maxSourceDurationSeconds: { type: 'number' } },
          },
        },
      },
    });
  });
});
