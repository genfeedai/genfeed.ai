import type { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import { ClipperClipEditService } from '@api/collections/clipper-projects/services/clipper-clip-edit.service';
import type { ClipperGenerationService } from '@api/collections/clipper-projects/services/clipper-generation.service';
import type { ClipperResultsService } from '@api/collections/clipper-results/clipper-results.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it, vi } from 'vitest';

describe('ClipperClipEditService', () => {
  it('re-cuts from a stored transcript without the speech model decoding fields', async () => {
    const generateClips = vi.fn().mockResolvedValue({
      clipperResultIds: ['clip-2'],
      providerJobIds: ['job-1'],
      queuedClipCount: 1,
    });
    const service = new ClipperClipEditService(
      {
        findOne: async () => ({
          source: { durationSeconds: 120 },
          sourceVideoS3Key: 'ingredients/videos/upload-1.mp4',
          transcriptSegments: [
            {
              avg_logprob: -0.2,
              end: 40,
              id: 0,
              seek: 0,
              start: 0,
              text: 'The good teams post better.',
              tokens: [1, 2],
            },
          ],
        }),
        patch: vi.fn(),
      } as unknown as ClipperProjectsService,
      {
        findOne: async () => ({
          endTime: 40,
          mode: 'raw-cut',
          projectId: 'project-1',
          startTime: 0,
          status: 'completed',
          title: 'Post better',
        }),
        patch: vi.fn(),
      } as unknown as ClipperResultsService,
      { generateClips } as unknown as ClipperGenerationService,
      createMockLogger(),
    );

    await service.editClip('org-1', 'user-1', {
      clipperResultId: 'clip-1',
      endTime: 30,
      startTime: 5,
    });

    expect(generateClips.mock.calls[0]?.[0].transcriptSegments).toEqual([
      { end: 40, start: 0, text: 'The good teams post better.' },
    ]);
  });
});
