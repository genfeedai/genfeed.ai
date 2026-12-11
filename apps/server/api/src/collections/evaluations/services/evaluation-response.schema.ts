import { z } from 'zod';

const evaluationDimensionSchema = z
  .object({ overall: z.number().min(0).max(100) })
  .loose();
export const evaluationResponsePayloadSchema = z.object({
  overallScore: z.number().min(0).max(100),
  scores: z
    .object({
      brand: evaluationDimensionSchema.optional(),
      engagement: evaluationDimensionSchema.optional(),
      technical: evaluationDimensionSchema.optional(),
      persuasion: z.unknown().optional(),
    })
    .optional(),
  flags: z
    .object({
      isFlagged: z.boolean().optional(),
      reasons: z.array(z.string()).optional(),
      severity: z.string().optional(),
    })
    .optional(),
  strengths: z.array(z.string()).optional(),
  suggestions: z.array(z.string()).optional(),
  weaknesses: z.array(z.string()).optional(),
});
export type EvaluationResponsePayload = z.infer<
  typeof evaluationResponsePayloadSchema
>;
