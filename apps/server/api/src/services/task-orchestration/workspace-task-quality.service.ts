import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

const workspaceQualitySchema = z.object({
  dimensions: z
    .array(
      z.object({
        label: z.string().min(1),
        notes: z.string().optional(),
        score: z.number().min(0).max(1),
      }),
    )
    .min(1),
  gate: z.enum(['pass', 'needs_revision', 'fail']),
  score: z.number().min(0).max(1),
  suggestedFixes: z.array(z.string()),
  summary: z.string().optional(),
  winnerSummary: z.string().optional(),
});

type AssessmentContext = { repairLoopUsed: boolean; rubricVersion: string };
export type WorkspaceTaskQualityAssessmentResult = AssessmentContext &
  (
    | (z.infer<typeof workspaceQualitySchema> & {
        assessmentState: 'evaluated';
      })
    | {
        assessmentState: 'unavailable';
        dimensions: [];
        gate: 'needs_revision';
        score: null;
        suggestedFixes: string[];
        summary: string;
        winnerSummary?: string;
      }
  );

export interface WorkspaceTaskQualityAssessmentInput {
  outputType?: string;
  platforms?: string[];
  repairLoopUsed?: boolean;
  request: string;
  summaries: string[];
}

@Traced()
@Injectable()
export class WorkspaceTaskQualityService {
  private readonly rubricVersion = 'founder-gtm-v1';
  private readonly logContext = 'WorkspaceTaskQualityService';

  constructor(
    private readonly llmDispatcherService: LlmDispatcherService,
    private readonly logger: LoggerService,
  ) {}

  async assess(
    input: WorkspaceTaskQualityAssessmentInput,
    organizationId?: string,
  ): Promise<WorkspaceTaskQualityAssessmentResult> {
    try {
      const response = await this.llmDispatcherService.completeStructured(
        {
          max_tokens: 900,
          schema: workspaceQualitySchema,
          schemaName: 'workspace_content_quality',
          messages: [
            {
              content: this.buildSystemPrompt(),
              role: 'system',
            },
            {
              content: this.buildUserPrompt(input),
              role: 'user',
            },
          ],
          model: LLM_DEFAULTS.fastText,
          temperature: 0.1,
        },
        organizationId,
      );

      return {
        ...response,
        assessmentState: 'evaluated',
        repairLoopUsed: input.repairLoopUsed ?? false,
        rubricVersion: this.rubricVersion,
      };
    } catch (error: unknown) {
      this.logger.warn(`${this.logContext}: quality assessment failed`, {
        error,
      });
      return this.unavailableAssessment(input);
    }
  }

  private buildSystemPrompt(): string {
    return [
      'You evaluate founder-led GTM content quality for Genfeed.',
      'Return strict JSON with keys: score, gate, summary, winnerSummary, suggestedFixes, dimensions.',
      'Score must be 0..1.',
      'gate must be one of: pass, needs_revision, fail.',
      'dimensions must be an array of objects with keys: label, score, notes.',
      'Judge for founder-led technical GTM quality: sharpness, clarity, specificity, novelty, usefulness, voice fit, and platform fit.',
      'Prefer practical, opinionated, concrete writing. Penalize fluff, vague AI hype, and generic marketing language.',
      'Use this dimension set when relevant: voice_match, clarity, specificity, novelty, usefulness, hook_strength, platform_fit.',
      'Do not wrap JSON in markdown fences.',
    ].join('\n');
  }

  private buildUserPrompt(input: WorkspaceTaskQualityAssessmentInput): string {
    return JSON.stringify(
      {
        outputType: input.outputType ?? 'unknown',
        platforms: input.platforms ?? [],
        repairLoopUsed: input.repairLoopUsed ?? false,
        request: input.request,
        summaries: input.summaries,
      },
      null,
      2,
    );
  }

  private unavailableAssessment(
    input: WorkspaceTaskQualityAssessmentInput,
  ): WorkspaceTaskQualityAssessmentResult {
    return {
      assessmentState: 'unavailable',
      dimensions: [],
      gate: 'needs_revision',
      repairLoopUsed: input.repairLoopUsed ?? false,
      rubricVersion: this.rubricVersion,
      score: null,
      suggestedFixes: ['Retry the assessment or review the content.'],
      summary: 'Quality assessment unavailable. No quality score was recorded.',
      winnerSummary: input.summaries[0],
    };
  }
}
