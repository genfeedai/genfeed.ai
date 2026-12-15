import { MEDIA_ASSESSMENT_DIMENSIONS } from '@genfeedai/contracts/api-types/contracts';
import { describe, expect, it, vi } from 'vitest';
import { readAssessmentMedia } from './media-assessment-bytes.util';
import { MediaContentAssessmentService } from './media-content-assessment.service';

vi.mock('./media-assessment-bytes.util', () => ({
  readAssessmentMedia: vi.fn(),
}));

function setup(
  status: 'pass' | 'not_assessed' = 'pass',
  mimeType = 'audio/wav',
) {
  vi.mocked(readAssessmentMedia).mockResolvedValue({
    bytes: Buffer.from('audio bytes'),
    mimeType,
  });
  const asset = {
    category: mimeType.startsWith('video/') ? 'VIDEO' : 'AUDIO',
    cdnUrl: 'https://cdn.example/asset.wav',
    brandId: 'brand',
  };
  const ingredients = { findOne: vi.fn().mockResolvedValue(asset) };
  const dispatcher = {
    completeMediaStructured: vi.fn().mockResolvedValue({
      score: 9,
      feedback: [],
      suggestions: [],
      checks: MEDIA_ASSESSMENT_DIMENSIONS.map((dimension) => ({
        dimension,
        status,
        severity: 'info',
        evidence: 'Observed evidence',
        startSeconds: null,
        endSeconds: null,
      })),
    }),
  };
  const service = new MediaContentAssessmentService(
    ingredients as never,
    dispatcher as never,
    { resolve: vi.fn().mockResolvedValue(null) } as never,
  );
  return { service, dispatcher, ingredients };
}
const input = {
  contentId: 'asset',
  kind: 'audio' as const,
  organizationId: 'org',
};

describe('native media assessment', () => {
  it('submits actual audio bytes and prevents visual claims from audio-only input', async () => {
    const { service, dispatcher, ingredients } = setup();
    const result = await service.assess(input);
    expect(ingredients.findOne).toHaveBeenCalledWith({
      id: 'asset',
      organizationId: 'org',
      isDeleted: false,
    });
    expect(dispatcher.completeMediaStructured.mock.calls[0][0].media).toEqual({
      type: 'input_audio',
      input_audio: {
        data: Buffer.from('audio bytes').toString('base64'),
        format: 'wav',
      },
    });
    expect(
      result.checks.find((check) => check.dimension === 'visual')?.status,
    ).toBe('not_applicable');
    expect(result.evidence).toMatchObject({
      inputModality: 'audio',
      exactTimingVerified: false,
      isDecisionGrade: false,
    });
    expect(result.evidence.artifactDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
  });
  it.each([
    ['video', 'video/mp4', 'openai/gpt-6.3-astra'],
    ['video', 'video/webm', 'google/gemini-4-hydrogen'],
    ['audio', 'audio/wav', 'google/gemini-4-hydrogen'],
  ] as const)('judges %s in %s with %s', async (kind, mimeType, model) => {
    const { service, dispatcher } = setup('pass', mimeType);
    const result = await service.assess({ ...input, kind });
    expect(dispatcher.completeMediaStructured.mock.calls[0][0].model).toBe(
      model,
    );
    expect(result.evidence.judgeModel).toBe(model);
  });
  it('does not retain an overall score when nothing was assessed', async () => {
    const { service } = setup('not_assessed');
    expect(await service.assess(input)).toMatchObject({
      score: null,
      assessmentState: 'unassessed',
      needsReview: true,
    });
  });
  it('refuses a wrong-modality asset before downloading or judging', async () => {
    const { service, dispatcher } = setup();
    await expect(service.assess({ ...input, kind: 'video' })).rejects.toThrow(
      'modality',
    );
    expect(dispatcher.completeMediaStructured).not.toHaveBeenCalled();
  });
  it('does not download an asset missing from the tenant-scoped lookup', async () => {
    const { service, ingredients, dispatcher } = setup();
    ingredients.findOne.mockResolvedValue(null);
    await expect(service.assess(input)).rejects.toThrow('not found');
    expect(dispatcher.completeMediaStructured).not.toHaveBeenCalled();
  });
});
