import { z } from 'zod';

const segment = z
  .object({ start: z.number().nonnegative(), end: z.number().nonnegative() })
  .refine((value) => value.end >= value.start, 'Segment end precedes start');
const nullableNumber = z.number().nullable();
export const videoQaReportSchema = z
  .object({
    passed: z.boolean(),
    decodeOk: z.boolean(),
    durationSeconds: nullableNumber,
    width: nullableNumber,
    height: nullableNumber,
    frameRate: nullableNumber,
    streams: z.array(
      z.object({
        codecType: z.string(),
        codecName: z.string().nullable(),
        width: nullableNumber,
        height: nullableNumber,
        frameRate: nullableNumber,
        channels: nullableNumber,
      }),
    ),
    blackSegments: z.array(segment),
    freezeSegments: z.array(segment),
    loudnessLufs: nullableNumber,
    loudnessTargetLufs: z.number(),
    loudnessDeviation: nullableNumber,
    contactSheetUrl: z.string().nullable(),
    failures: z.array(
      z.object({
        code: z.enum([
          'DECODE_FAILED',
          'DURATION_MISMATCH',
          'RESOLUTION_MISMATCH',
          'FRAME_RATE_MISMATCH',
          'STREAM_LAYOUT_MISMATCH',
          'BLACK_FRAMES',
          'FREEZE_FRAMES',
          'LOUDNESS_OFF_TARGET',
          'AUDIO_ANALYSIS_UNAVAILABLE',
          'TRUE_PEAK_EXCEEDED',
          'SILENCE_TOO_LONG',
          'CAPTION_TIMING_INVALID',
        ]),
        message: z.string(),
        timestamp: nullableNumber,
      }),
    ),
    signalAnalysis: z
      .object({
        truePeakDbfs: nullableNumber,
        silenceSegments: z.array(segment),
        sceneCuts: z.array(z.number().nonnegative()),
        shotDurations: z.array(z.number().nonnegative()),
        beatCutOffsetsMs: z.array(z.number().nonnegative()).nullable(),
        cutsPerMinute: nullableNumber,
        captionEvidence: z.enum(['declared-cues', 'not_assessed']),
        rhythmVerdict: z.literal('not_assessed'),
      })
      .optional(),
  })
  .superRefine((report, ctx) => {
    if (
      report.passed !== (report.failures.length === 0) ||
      (report.passed && !report.decodeOk)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'A passed report must decode and have no failures',
        path: ['passed'],
      });
    }
  });

export const editorRenderAssessmentSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('evaluated'),
    checkedAt: z.iso.datetime(),
    report: videoQaReportSchema,
  }),
  z.object({
    state: z.literal('unavailable'),
    checkedAt: z.iso.datetime(),
    reason: z.literal('signal_inspection_unavailable'),
  }),
]);
export type EditorRenderAssessment = z.infer<
  typeof editorRenderAssessmentSchema
>;
