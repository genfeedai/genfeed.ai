import { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import { type ClipperProjectDocument } from '@api/collections/clipper-projects/schemas/clipper-project.schema';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { briefFallbackNotice } from '@api/services/harness/harness-brief.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import {
  getDefaultModel,
  OpenRouterModelTier,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  Injectable,
  InternalServerErrorException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

const NO_BRAND_NOTICE =
  "This project has no brand, so the rewrite used Genfeed's default style. Choose a brand for the project to write in its voice.";
const BRAND_RULES_UNAVAILABLE =
  'Brand context is unavailable. Try again in a moment.';

export interface HighlightRewriteCaller {
  apiKeyId?: string;
  isApiKey?: boolean;
  scopes?: string[];
  userId?: string;
}

export interface HighlightRewriteResult {
  notice?: string;
  originalScript: string;
  rewrittenScript: string;
}

@Traced()
@Injectable()
export class HighlightRewriteService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly openRouterService: OpenRouterService,
    private readonly clipperProjectsService: ClipperProjectsService,
    private readonly loggerService: LoggerService,
    @Optional()
    private readonly harnessGenerationService?: HarnessGenerationService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {}

  /**
   * The project's brand rules, ahead of the rewrite prompt. A project with no
   * brand has none to apply and says so; a brand whose rules cannot be read
   * gets the default packs and a notice. A failed lookup fails the rewrite.
   */
  private async resolveBrandRules(
    project: ClipperProjectDocument,
    organizationId: string,
    platform: string,
    topic: string,
    caller: HighlightRewriteCaller,
  ): Promise<{ notice?: string; rules?: string }> {
    const brandId = project.brandId ? String(project.brandId) : undefined;
    if (!brandId) {
      return { notice: NO_BRAND_NOTICE };
    }
    const harness =
      this.harnessGenerationService ??
      resolveOptionalProvider(this.moduleRef, HarnessGenerationService);
    if (!harness) {
      return {};
    }
    const brief = await harness.resolveTextBrief({
      ...caller,
      brandId,
      contentType: 'script',
      includeContentMemory: true,
      objective: 'engagement',
      organizationId,
      platform,
      topic: topic.slice(0, 200),
    });
    const rules = harness.formatBrief(brief).trim();
    if (!rules) {
      throw new ServiceUnavailableException(BRAND_RULES_UNAVAILABLE);
    }
    const notice = briefFallbackNotice(brief);
    return { ...(notice ? { notice } : {}), rules };
  }

  /**
   * Build the viral-rewrite system prompt for a given platform + tone.
   */
  buildPrompt(
    originalScript: string,
    platform: string,
    tone: string,
    brandRules?: string,
  ): string {
    const brand = brandRules
      ? `${brandRules}\n\nWhere the brand rules above disagree with the rules below, the brand rules win.\n\n`
      : '';
    return `${brand}You are a viral content writer specializing in short-form video scripts.

Rewrite the following script to be more viral for ${platform}.

Rules:
- Start with a hook in the first 3 words that grabs attention immediately
- Use short punchy sentences (max 15 words each)
- Add pattern interrupts naturally ("Wait—", "Here's the thing:", "Nobody talks about this:")
- Keep the core message and key facts intact
- Remove filler words, passive voice, and hedging language
- End with a strong CTA or cliffhanger
- Target 30-60 seconds of spoken content (~75-150 words)
- Tone: ${tone}

Original script:
${originalScript}

Return ONLY the rewritten script. No explanation, no markdown, just the script text.`;
  }

  /**
   * Rewrite a highlight script using LLM and persist to DB.
   */
  async rewrite(
    projectId: string,
    highlightId: string,
    organizationId: string,
    platform: string,
    tone: string,
    caller: HighlightRewriteCaller = {},
  ): Promise<HighlightRewriteResult> {
    const project: ClipperProjectDocument | null =
      await this.clipperProjectsService.findOne({
        id: projectId,
        isDeleted: false,
        organizationId,
      });

    if (!project) {
      throw new NotFoundException('ClipperProject', projectId);
    }

    const highlights = project.highlights || [];
    const highlight = highlights.find((h) => h.id === highlightId);

    if (!highlight) {
      throw new NotFoundException({
        message: `Highlight ${highlightId} not found in project ${projectId}`,
      });
    }

    const originalScript = highlight.script || highlight.summary || '';

    if (!originalScript.trim()) {
      throw new NotFoundException({
        message: `Highlight ${highlightId} has no script to rewrite`,
      });
    }

    const { notice, rules } = await this.resolveBrandRules(
      project,
      organizationId,
      platform,
      originalScript,
      caller,
    );
    const prompt = this.buildPrompt(originalScript, platform, tone, rules);

    let rewrittenScript: string;

    try {
      const response = await this.openRouterService.chatCompletion({
        max_tokens: 500,
        messages: [{ content: prompt, role: 'user' }],
        model: getDefaultModel(OpenRouterModelTier.FAST),
        temperature: 0.8,
      });

      rewrittenScript = response.choices?.[0]?.message?.content?.trim() || '';

      if (!rewrittenScript) {
        throw new Error('Empty response from LLM');
      }
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName}.rewrite LLM call failed`,
        { error, highlightId, projectId },
      );
      throw new InternalServerErrorException(
        'Failed to rewrite script. Please try again.',
      );
    }

    // Persist the rewritten script to the highlight in DB
    const updatedHighlights = highlights.map((h) =>
      h.id === highlightId ? { ...h, script: rewrittenScript } : h,
    );

    await this.clipperProjectsService.patch(projectId, {
      highlights: updatedHighlights,
    });

    return { ...(notice ? { notice } : {}), originalScript, rewrittenScript };
  }
}
