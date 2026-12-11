import { describe, expect, it } from 'vitest';
import {
  EDITOR_RENDERER_VERSION,
  parseEditorRenderOutputMetadata,
} from '../../interfaces/editor/editor-export-contract.interface';

const output = {
  durationFrames: 30,
  durationSeconds: 1,
  fps: 30,
  width: 720,
  height: 1280,
  rendererVersion: EDITOR_RENDERER_VERSION,
  s3Key: 'video',
  size: 10,
  url: 'https://cdn.example/video',
};
describe('persisted export quality evidence', () => {
  it('preserves explicit unavailable evidence through output validation', () => {
    const qualityAssessment = {
      state: 'unavailable',
      checkedAt: '2026-12-11T00:00:00.000Z',
      reason: 'signal_inspection_unavailable',
    };
    expect(
      parseEditorRenderOutputMetadata({ ...output, qualityAssessment })
        .qualityAssessment,
    ).toEqual(qualityAssessment);
  });
  it('refuses a success claim without the measured report', () => {
    expect(() =>
      parseEditorRenderOutputMetadata({
        ...output,
        qualityAssessment: {
          state: 'evaluated',
          checkedAt: '2026-12-11T00:00:00.000Z',
          report: { passed: true },
        },
      }),
    ).toThrow();
  });
});
