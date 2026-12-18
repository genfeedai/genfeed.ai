import { BrandOsRevisionsService } from '@api/collections/brands/services/brand-os-revisions.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import { brandContextBudgetForModel } from '@api/services/agent-context-assembly/brand-context-budget.util';
import { PlanPerformanceContextService } from '@api/services/content-engine/plan-performance-context.service';
import { briefFallbackNotice } from '@api/services/harness/harness-brief.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import {
  STUDIO_MEDIA_PROPOSALS_SCHEMA_NAME,
  STUDIO_PROPOSAL_ASPECT_RATIOS,
  STUDIO_PROPOSAL_DEFAULT_COUNT,
  STUDIO_STORYBOARD_PROPOSALS_SCHEMA_NAME,
  STUDIO_TURBO_ANGLE_MAX_LENGTH,
  STUDIO_TURBO_PROPOSALS_SCHEMA_NAME,
  type StudioProposalSurface,
  type StudioProposalsResult,
  studioMediaProposalGenerationSchema,
  studioStoryboardProposalGenerationSchema,
  studioTurboProposalGenerationSchema,
} from '@genfeedai/contracts/api-types/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import type { ContentKind } from '@genfeedai/harness';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export interface StudioProposalsRequest {
  brandId: string;
  count?: number;
  organizationId: string;
  surface: StudioProposalSurface;
  userId: string;
}

/**
 * Context window of `LLM_DEFAULTS.creativeAgent` (Claude Sonnet 5.5). It sets
 * how long a brand's required rules may be before proposals are refused.
 */
const STUDIO_PROPOSALS_MODEL_CONTEXT_TOKENS = 1_000_000;
const STUDIO_PROPOSALS_BRIEF_CHARACTER_BUDGET = brandContextBudgetForModel(
  STUDIO_PROPOSALS_MODEL_CONTEXT_TOKENS,
);

const STUDIO_PROPOSALS_BRAND_CONTEXT_UNAVAILABLE =
  'Brand context could not be loaded for these proposals, so nothing was drafted. Try again.';

const SURFACE_CONTENT_KIND: Record<StudioProposalSurface, ContentKind> = {
  image: 'image',
  storyboard: 'video-script',
  turbo: 'post',
  video: 'video',
};

const SURFACE_INSTRUCTIONS: Record<StudioProposalSurface, string> = {
  image: `Propose still images. Each prompt is a complete, model-ready image prompt (subject, setting, composition, lighting, style) of 40-120 words. Pick the aspect ratio that suits where the brand posts (${STUDIO_PROPOSAL_ASPECT_RATIOS.join(', ')}).`,
  storyboard:
    'Propose short videos as storyboards. Each brief is 2-4 sentences on the story and the outcome for the viewer. Each shot describes what is on screen; the shots add up to 15-60 seconds.',
  turbo: `Propose batches of social content ideas for the brand's idea generator. Each angle is one or two sentences (at most ${STUDIO_TURBO_ANGLE_MAX_LENGTH} characters) naming the theme and what makes it worth posting. Pick the formats that suit it (image, video, avatar) and a batch size between 3 and 18 ideas.`,
  video: `Propose short videos. Each prompt is a complete, model-ready video prompt (subject, action, camera movement, setting, style) of 40-120 words for a 5-10 second clip. Pick the aspect ratio that suits where the brand posts (${STUDIO_PROPOSAL_ASPECT_RATIOS.join(', ')}).`,
};

/**
 * Agent-written Studio drafts (#7341). Only a brand with an approved Brand OS
 * gets proposals; every other brand keeps today's empty composer.
 */
@Traced()
@Injectable()
export class StudioProposalsService {
  constructor(
    private readonly agentContextAssemblyService: AgentContextAssemblyService,
    private readonly brandOsRevisionsService: BrandOsRevisionsService,
    private readonly llmDispatcherService: LlmDispatcherService,
    private readonly planPerformanceContextService: PlanPerformanceContextService,
    private readonly harnessGenerationService: HarnessGenerationService,
    private readonly logger: LoggerService,
  ) {}

  async propose(
    request: StudioProposalsRequest,
  ): Promise<StudioProposalsResult> {
    const { brandId, organizationId, surface, userId } = request;
    const approved = await this.brandOsRevisionsService.findApproved(
      organizationId,
      brandId,
    );
    if (!approved) {
      return surface === 'storyboard'
        ? { isBrandApproved: false, proposals: [], surface }
        : surface === 'turbo'
          ? { isBrandApproved: false, proposals: [], surface }
          : { isBrandApproved: false, proposals: [], surface };
    }

    const { notice, text: harnessBrief } =
      await this.resolveHarnessBrief(request);
    const noticeResult = notice ? { notice } : {};
    const [context, performance] = await Promise.all([
      this.agentContextAssemblyService.assembleContext({
        brandId,
        layers: { performancePatterns: true },
        organizationId,
        query: `${surface} content ideas`,
        userId,
      }),
      this.planPerformanceContextService.build({ brandId, organizationId }),
    ]);
    if (!context) throw new NotFoundException('Brand');

    const count = request.count ?? STUDIO_PROPOSAL_DEFAULT_COUNT;
    const systemPrompt = [
      this.agentContextAssemblyService.buildSystemPrompt(
        `You are ${context.brandName}'s creative director. You write ready-to-generate drafts for the brand's studio, so the team can create without writing a prompt. Stay on brand: voice, audience, visual identity and what already performs.`,
        context,
      ),
      harnessBrief,
    ].join('\n\n');
    const userPrompt = [
      `Write ${count} distinct proposals. ${SURFACE_INSTRUCTIONS[surface]}`,
      'Give each one a short title and a one-sentence "why" that names the brand signal or performance pattern it builds on.',
      performance.section,
    ]
      .filter(Boolean)
      .join('\n\n');
    const messages = [
      { content: systemPrompt, role: 'system' as const },
      { content: userPrompt, role: 'user' as const },
    ];

    if (surface === 'storyboard') {
      const { proposals } = await this.llmDispatcherService.completeStructured(
        {
          messages,
          model: LLM_DEFAULTS.creativeAgent,
          schema: studioStoryboardProposalGenerationSchema,
          schemaName: STUDIO_STORYBOARD_PROPOSALS_SCHEMA_NAME,
          temperature: 0.8,
        },
        organizationId,
      );
      return { isBrandApproved: true, ...noticeResult, proposals, surface };
    }

    if (surface === 'turbo') {
      const { proposals } = await this.llmDispatcherService.completeStructured(
        {
          messages,
          model: LLM_DEFAULTS.creativeAgent,
          schema: studioTurboProposalGenerationSchema,
          schemaName: STUDIO_TURBO_PROPOSALS_SCHEMA_NAME,
          temperature: 0.8,
        },
        organizationId,
      );
      return { isBrandApproved: true, ...noticeResult, proposals, surface };
    }

    const { proposals } = await this.llmDispatcherService.completeStructured(
      {
        messages,
        model: LLM_DEFAULTS.creativeAgent,
        schema: studioMediaProposalGenerationSchema,
        schemaName: STUDIO_MEDIA_PROPOSALS_SCHEMA_NAME,
        temperature: 0.8,
      },
      organizationId,
    );
    return { isBrandApproved: true, ...noticeResult, proposals, surface };
  }

  /**
   * Proposals are copy the team generates from, so they are written against
   * the composed harness brief. When the brand's own rules cannot be read the
   * default packs are used and the result carries a notice.
   */
  private async resolveHarnessBrief({
    brandId,
    organizationId,
    surface,
    userId,
  }: StudioProposalsRequest): Promise<{ notice?: string; text: string }> {
    const brief = await this.harnessGenerationService.resolveTextBrief({
      brandId,
      contentType: SURFACE_CONTENT_KIND[surface],
      includeContentMemory: true,
      organizationId,
      topic: `${surface} content ideas`,
      userId,
    });
    const formatted = this.harnessGenerationService
      .formatBriefWithinBudget(brief, STUDIO_PROPOSALS_BRIEF_CHARACTER_BUDGET)
      .trim();
    // The three refusals read the same to the member; the log names which one
    // fired so a recurrence can be attributed without the brand's content.
    const unavailableReason = !brief
      ? 'brief_missing'
      : !formatted
        ? 'brief_empty'
        : formatted.length > STUDIO_PROPOSALS_BRIEF_CHARACTER_BUDGET
          ? 'brief_over_budget'
          : null;
    if (unavailableReason) {
      this.logger.warn(`${this.constructor.name} harness brief unavailable`, {
        brandId,
        characterBudget: STUDIO_PROPOSALS_BRIEF_CHARACTER_BUDGET,
        formattedLength: formatted.length,
        organizationId,
        reason: unavailableReason,
        surface,
      });
      throw new ServiceUnavailableException(
        STUDIO_PROPOSALS_BRAND_CONTEXT_UNAVAILABLE,
      );
    }
    const notice = briefFallbackNotice(brief);
    return { ...(notice ? { notice } : {}), text: formatted };
  }
}
