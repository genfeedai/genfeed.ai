/**
 * Schema-enforced shape of the content-quality scorer's model answer (#4873).
 *
 * The score is the product rubric's 1-10 band; feedback and suggestions are
 * prose the reviewer reads, which is why this path keeps an LLM rather than a
 * typed decision.
 */

import { z } from 'zod';

export const contentQualityScoringSchema = z.object({
  feedback: z.array(z.string()),
  score: z.number().min(1).max(10),
  suggestions: z.array(z.string()),
});

export type ContentQualityScoring = z.infer<typeof contentQualityScoringSchema>;

export const CONTENT_QUALITY_SCORING_SCHEMA_NAME = 'content_quality_scoring';

export const MEDIA_ASSESSMENT_DIMENSIONS = [
  'brief',
  'visual',
  'voice',
  'audio',
  'motion',
  'editing',
] as const;
export const mediaContentAssessmentSchema = z
  .object({
    score: z.number().min(1).max(10).nullable(),
    feedback: z.array(z.string()),
    suggestions: z.array(z.string()),
    checks: z
      .array(
        z
          .object({
            dimension: z.enum(MEDIA_ASSESSMENT_DIMENSIONS),
            status: z.enum(['pass', 'fail', 'not_assessed', 'not_applicable']),
            severity: z.enum(['info', 'warning', 'critical']),
            evidence: z.string().min(1),
            startSeconds: z.number().nonnegative().nullable(),
            endSeconds: z.number().nonnegative().nullable(),
          })
          .strict(),
      )
      .length(MEDIA_ASSESSMENT_DIMENSIONS.length),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      new Set(value.checks.map((check) => check.dimension)).size !==
      MEDIA_ASSESSMENT_DIMENSIONS.length
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Each media dimension must appear exactly once',
        path: ['checks'],
      });
    }
    value.checks.forEach((check, index) => {
      if (
        check.startSeconds !== null &&
        check.endSeconds !== null &&
        check.endSeconds < check.startSeconds
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Evidence end precedes start',
          path: ['checks', index],
        });
      }
    });
  });
export type MediaContentAssessment = z.infer<
  typeof mediaContentAssessmentSchema
>;

/**
 * Bounded rubric for visual content (#4881). Enums rather than prose so the
 * flags below are derived deterministically, never parsed from text.
 */
export const visionRubricSchema = z
  .object({
    artifactLevel: z.enum(['none', 'minor', 'severe']),
    brandReadiness: z.enum(['ready', 'needs_polish', 'not_ready']),
    compositionQuality: z.enum(['strong', 'acceptable', 'weak']),
    hookStrength: z.enum(['strong', 'moderate', 'weak']),
  })
  .strict();

export const contentQualityVisionScoringSchema = contentQualityScoringSchema
  .extend({ rubric: visionRubricSchema })
  .strict();

export type VisionRubric = z.infer<typeof visionRubricSchema>;
export type ContentQualityVisionScoring = z.infer<
  typeof contentQualityVisionScoringSchema
>;

export const CONTENT_QUALITY_VISION_SCORING_SCHEMA_NAME =
  'content_quality_vision_scoring';

export const visionFlagReasonValues = [
  'minor_artifacts',
  'needs_brand_polish',
  'not_brand_ready',
  'severe_artifacts',
  'weak_composition',
] as const;
export type VisionFlagReason = (typeof visionFlagReasonValues)[number];

/** Rubric value → flag reason and severity. Unlisted values raise nothing. */
const VISION_FLAG_RULES: ReadonlyArray<{
  matches: (rubric: VisionRubric) => boolean;
  reason: VisionFlagReason;
  severity: 'critical' | 'info' | 'warning';
}> = [
  {
    matches: (rubric) => rubric.artifactLevel === 'severe',
    reason: 'severe_artifacts',
    severity: 'critical',
  },
  {
    matches: (rubric) => rubric.brandReadiness === 'not_ready',
    reason: 'not_brand_ready',
    severity: 'critical',
  },
  {
    matches: (rubric) => rubric.compositionQuality === 'weak',
    reason: 'weak_composition',
    severity: 'warning',
  },
  {
    matches: (rubric) => rubric.artifactLevel === 'minor',
    reason: 'minor_artifacts',
    severity: 'info',
  },
  {
    matches: (rubric) => rubric.brandReadiness === 'needs_polish',
    reason: 'needs_brand_polish',
    severity: 'info',
  },
];

const SEVERITY_RANK = { critical: 2, info: 0, warning: 1 } as const;

/**
 * Typed flags from the rubric. `isFlagged` is true for any `warning` or
 * `critical` reason; `info` reasons are recorded but never flag.
 */
export function deriveVisionFlags(rubric: VisionRubric): {
  isFlagged: boolean;
  reasons: VisionFlagReason[];
  severity: 'critical' | 'info' | 'warning';
} {
  const matched = VISION_FLAG_RULES.filter((rule) => rule.matches(rubric));
  const severity = matched.reduce<'critical' | 'info' | 'warning'>(
    (worst, rule) =>
      SEVERITY_RANK[rule.severity] > SEVERITY_RANK[worst]
        ? rule.severity
        : worst,
    'info',
  );
  return {
    isFlagged: severity !== 'info',
    reasons: matched.map((rule) => rule.reason),
    severity,
  };
}
