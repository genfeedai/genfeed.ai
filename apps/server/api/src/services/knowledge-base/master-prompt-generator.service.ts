import { isDeepStrictEqual } from 'node:util';
import { BRAND_PROFILE_GENERATION_CREDIT_COST } from '@api/collections/brands/constants/brand-profile.constant';
import {
  BrandVoiceValidationError,
  buildBrandProfileAnalysisPrompt,
  parseGeneratedBrandProfile,
} from '@api/collections/brands/utils/brand-profile-generation.util';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { baseModelKey } from '@api/collections/models/utils/model-key.util';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import {
  BusinessLogicException,
  InsufficientCreditsException,
} from '@api/exceptions/business-logic.exception';
import {
  releaseTextCredits,
  reserveTextCredits,
  settleTextCredits,
  type TextCreditHold,
} from '@api/helpers/utils/credits/text-credit-hold.util';
import {
  calculateSettledTextCredits,
  getMinimumTextCredits,
} from '@api/helpers/utils/text-pricing/text-pricing.util';
import {
  type TextByokDispatch,
  textDispatchApiKey,
} from '@api/services/byok/text-dispatch-byok.util';
import { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { ActivitySource, KnowledgeBaseCategory } from '@genfeedai/contracts';
import type {
  IExtractedBrandData,
  IMasterPrompt,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable, RequestTimeoutException } from '@nestjs/common';

const JSON_VALUE_PATTERN = /[[{][\s\S]*[\]}]/;

export const DEFAULT_BRAND_VOICE_ANALYSIS = {
  audience: 'General audience',
  hashtags: [],
  taglines: [],
  tone: 'Professional',
  values: [],
  voice: 'Friendly and informative',
};

/**
 * True for the placeholder voice returned when the analysis model failed.
 * Saving it would give every such brand the same "Professional, friendly" voice,
 * so callers keep the scraped data and leave the voice unset.
 */
export function isFallbackBrandVoice(
  voice: IExtractedBrandData['brandVoice'],
): boolean {
  return (
    Boolean(voice) && isDeepStrictEqual(voice, DEFAULT_BRAND_VOICE_ANALYSIS)
  );
}

/**
 * System prompts for generating brand master prompts
 */
const MASTER_PROMPT_SYSTEM_PROMPT = `You are an AI content strategist. Based on the brand information provided, generate system prompts that can be used to create content consistent with the brand's voice and values.

Generate 4 master prompts for the following categories:
1. Brand Voice - A system prompt for maintaining consistent brand voice
2. Content Guidelines - Guidelines for content creation
3. Audience Targeting - How to address the target audience
4. Tone & Style - Specific tone and style instructions

Respond in JSON format with an array of prompts:
[
  {
    "category": "brand_voice",
    "title": "Brand Voice System Prompt",
    "prompt": "The full system prompt text...",
    "guidance": "Optional usage guidance"
  }
]`;

/**
 * MasterPromptGeneratorService
 *
 * Uses AI to analyze brand content and generate:
 * - Brand voice analysis (tone, voice, audience, values)
 * - Master prompts for content generation
 */
interface BrandVoiceAnalysisOptions {
  deadlineAt?: number;
  onCreditsSettled?: (credits: number) => void;
}

type MasterPromptBillingContext = {
  /** Brand the generation is attributed to; omit when no brand exists yet. */
  brandId?: string;
  organizationId: string;
  userId: string;
};

@Traced()
@Injectable()
export class MasterPromptGeneratorService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly modelsService: ModelsService,
    private readonly replicateService: ReplicateService,
    private readonly loggerService: LoggerService,
    private readonly textGenerationCreditsService: TextGenerationCreditsService,
  ) {}

  /**
   * Analyze brand content and generate voice profile
   */
  async analyzeBrandVoice(
    brandData: IExtractedBrandData,
    billingContext?: MasterPromptBillingContext,
    options?: BrandVoiceAnalysisOptions,
  ): Promise<IExtractedBrandData['brandVoice']> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${caller} starting`);
    let hold: TextCreditHold | undefined;

    try {
      this.assertAnalysisDeadline(options?.deadlineAt);
      const brandContext = this.buildBrandContext(brandData);

      // Construct prompt for Replicate text model
      const fullPrompt = buildBrandProfileAnalysisPrompt(brandContext);
      const input = {
        // The profile contract (12 fields + 6 prompt seeds) truncates at 1200.
        max_tokens: 2400,
        prompt: fullPrompt,
        temperature: 0.7,
      };

      const byok = await this.resolveByok(billingContext);
      if (!byok) {
        hold = await this.holdCredits(
          billingContext,
          BRAND_PROFILE_GENERATION_CREDIT_COST,
          'AI brand profile generation',
        );
      }

      this.assertAnalysisDeadline(options?.deadlineAt);
      const content = await this.replicateService.generateTextCompletionSync(
        DEFAULT_TEXT_MODEL,
        input,
        textDispatchApiKey(byok, DEFAULT_TEXT_MODEL),
      );

      if (!content) {
        throw new Error('No response from Replicate');
      }

      this.assertAnalysisDeadline(options?.deadlineAt);
      const analysis = parseGeneratedBrandProfile(content);
      if (!byok) {
        await this.settleHeldCredits(
          billingContext,
          hold,
          BRAND_PROFILE_GENERATION_CREDIT_COST,
          'AI brand profile generation',
        );
        if (billingContext)
          options?.onCreditsSettled?.(BRAND_PROFILE_GENERATION_CREDIT_COST);
      }

      this.loggerService.log(`${caller} completed`, { analysis });

      return {
        audience: analysis.audience.join(', '),
        audienceSegments: analysis.audience,
        competitors: analysis.strategy.competitors,
        doNotSoundLike: analysis.doNotSoundLike,
        goals: analysis.strategy.goals,
        hashtags: analysis.hashtags,
        messagingPillars: analysis.messagingPillars,
        offers: analysis.strategy.offers,
        prompting: analysis.prompting,
        sampleOutput: analysis.sampleOutput,
        taglines: analysis.taglines,
        tone: analysis.tone,
        topics: analysis.strategy.topics,
        values: analysis.values,
        voice: analysis.style,
      };
    } catch (error: unknown) {
      await this.releaseHeldCredits(billingContext, hold);
      // The model's reply did not satisfy the profile contract. The scan
      // continues on the placeholder voice below, so this is provider drift to
      // watch in the logs and not a fault to report.
      if (error instanceof BrandVoiceValidationError) {
        this.loggerService.warn(`${caller} failed`, {
          code: error.code,
          error: error.message,
        });
      } else {
        this.loggerService.error(`${caller} failed`, error);
      }

      if (
        error instanceof InsufficientCreditsException ||
        error instanceof RequestTimeoutException
      ) {
        throw error;
      }

      return structuredClone(DEFAULT_BRAND_VOICE_ANALYSIS);
    }
  }

  private assertAnalysisDeadline(deadlineAt?: number): void {
    if (deadlineAt !== undefined && Date.now() >= deadlineAt)
      throw new RequestTimeoutException('Brand scan timed out');
  }

  /**
   * Generate master prompts for content generation
   */
  async generateMasterPrompts(
    brandData: IExtractedBrandData,
    billingContext?: MasterPromptBillingContext,
  ): Promise<IMasterPrompt[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${caller} starting`);
    let hold: TextCreditHold | undefined;

    try {
      const brandContext = this.buildBrandContext(brandData);
      const voiceContext = brandData.brandVoice
        ? `\n\nBrand Voice Analysis:\n- Tone: ${brandData.brandVoice.tone}\n- Voice: ${brandData.brandVoice.voice}\n- Audience: ${brandData.brandVoice.audience}\n- Values: ${brandData.brandVoice.values?.join(', ')}`
        : '';

      // Construct prompt for Replicate text model
      const fullPrompt = `${MASTER_PROMPT_SYSTEM_PROMPT}\n\nGenerate master prompts for this brand:\n\n${brandContext}${voiceContext}\n\nRespond ONLY with a valid JSON array or object with a "prompts" key, no additional text.`;
      const input = {
        max_tokens: 2000,
        prompt: fullPrompt,
        temperature: 0.7,
      };

      const byok = await this.resolveByok(billingContext);
      if (!byok && billingContext) {
        hold = await this.holdCredits(
          billingContext,
          getMinimumTextCredits(await this.getDefaultTextModel()),
          'Master prompt generation',
        );
      }

      const { text: content, usage } =
        await this.replicateService.generateTextCompletionWithUsage(
          DEFAULT_TEXT_MODEL,
          input,
          textDispatchApiKey(byok, DEFAULT_TEXT_MODEL),
        );

      if (!content) {
        throw new Error('No response from Replicate');
      }

      if (!byok) {
        await this.settleHeldCredits(
          billingContext,
          hold,
          calculateSettledTextCredits(
            await this.getDefaultTextModel(),
            input,
            content,
            usage,
          ),
          'Master prompt generation',
        );
      }

      // Extract JSON from response (may contain markdown code blocks)
      const jsonMatch = content.match(JSON_VALUE_PATTERN);
      const jsonContent = jsonMatch ? jsonMatch[0] : content;
      const parsed = JSON.parse(jsonContent);
      const prompts: IMasterPrompt[] = Array.isArray(parsed)
        ? parsed
        : parsed.prompts || [];

      this.loggerService.log(`${caller} completed`, {
        promptCount: prompts.length,
      });

      return prompts;
    } catch (error: unknown) {
      await this.releaseHeldCredits(billingContext, hold);
      this.loggerService.error(`${caller} failed`, error);

      if (error instanceof InsufficientCreditsException) {
        throw error;
      }

      // Return default prompts on failure
      return this.getDefaultMasterPrompts(brandData);
    }
  }

  /**
   * Build context string from brand data for AI analysis
   */
  private buildBrandContext(brandData: IExtractedBrandData): string {
    const parts: string[] = [];

    if (brandData.companyName) {
      parts.push(`Company Name: ${brandData.companyName}`);
    }

    if (brandData.tagline) {
      parts.push(`Tagline: ${brandData.tagline}`);
    }

    if (brandData.description) {
      parts.push(`Description: ${brandData.description}`);
    }

    if (brandData.heroText) {
      parts.push(`Hero Text: ${brandData.heroText}`);
    }

    if (brandData.aboutText) {
      parts.push(`About: ${brandData.aboutText}`);
    }

    if (brandData.valuePropositions?.length) {
      parts.push(
        `Value Propositions:\n- ${brandData.valuePropositions.join('\n- ')}`,
      );
    }

    if (brandData.socialPostSamples?.length) {
      parts.push(
        `Public social posts (writing examples):\n- ${brandData.socialPostSamples.join('\n- ')}`,
      );
    }

    if (brandData.pageExcerpts?.length) {
      parts.push(`Other site pages:\n- ${brandData.pageExcerpts.join('\n- ')}`);
    }

    if (brandData.metaDescription) {
      parts.push(`Meta Description: ${brandData.metaDescription}`);
    }

    if (brandData.metaKeywords?.length) {
      parts.push(`Keywords: ${brandData.metaKeywords.join(', ')}`);
    }

    if (brandData.sourceUrl) {
      parts.push(`Website: ${brandData.sourceUrl}`);
    }

    return parts.join('\n\n');
  }

  /**
   * Get default master prompts when AI generation fails
   */
  private getDefaultMasterPrompts(
    brandData: IExtractedBrandData,
  ): IMasterPrompt[] {
    const companyName = brandData.companyName || 'the brand';
    const createdAt = new Date().toISOString();

    const buildPrompt = (
      id: string,
      title: string,
      prompt: string,
      description: string,
    ): IMasterPrompt => ({
      category: KnowledgeBaseCategory.DOCUMENT,
      createdAt,
      description,
      id,
      isActive: true,
      prompt,
      tags: ['default', 'master-prompt'],
      title,
      updatedAt: createdAt,
    });

    return [
      buildPrompt(
        'default-brand-voice',
        'Brand Voice System Prompt',
        `You are creating content for ${companyName}. Maintain a professional yet approachable tone. Focus on delivering value to the audience while staying true to the brand's core message.`,
        'Use this prompt as a system prompt for all content generation.',
      ),
      buildPrompt(
        'default-content-guidelines',
        'Content Creation Guidelines',
        `When creating content for ${companyName}, follow these guidelines:\n1. Keep messaging clear and concise\n2. Focus on benefits over features\n3. Use active voice\n4. Include relevant calls-to-action\n5. Maintain consistent terminology`,
        'Reference when creating any marketing content.',
      ),
      buildPrompt(
        'default-audience-targeting',
        'Audience Targeting Prompt',
        `When addressing ${companyName}'s audience, consider their needs and pain points. Speak to them as knowledgeable peers while making complex topics accessible. Address their goals and how ${companyName} helps achieve them.`,
        'Use to tailor content for the target audience.',
      ),
      buildPrompt(
        'default-tone-style',
        'Tone & Style Guidelines',
        `The tone for ${companyName} content should be:\n- Confident but not arrogant\n- Informative but engaging\n- Professional but personable\n- Clear but not oversimplified`,
        'Reference for maintaining consistent tone.',
      ),
    ];
  }

  /**
   * The single BYOK decision for a billed generation (#5380): the org's own
   * key pays and nothing is charged. Unbilled calls stay on the platform key.
   */
  private async resolveByok(
    billingContext?: MasterPromptBillingContext,
  ): Promise<TextByokDispatch | undefined> {
    if (!billingContext) {
      return undefined;
    }
    return this.textGenerationCreditsService.resolveDispatch(
      billingContext.organizationId,
      [DEFAULT_TEXT_MODEL],
    );
  }

  /**
   * Holds the credits a generation needs before the model runs, so concurrent
   * scans from an organization that can pay for one cannot all pass one
   * balance read. Without a billing context nothing is billed or held.
   */
  private async holdCredits(
    billingContext: MasterPromptBillingContext | undefined,
    requiredCredits: number,
    description: string,
  ): Promise<TextCreditHold | undefined> {
    if (!billingContext || requiredCredits <= 0) {
      return undefined;
    }

    try {
      return await reserveTextCredits(this.creditsUtilsService, {
        brandId: billingContext.brandId,
        description,
        holdCredits: requiredCredits,
        organizationId: billingContext.organizationId,
        source: ActivitySource.SCRIPT,
        userId: billingContext.userId,
        workloadType: 'brand-text-generation',
      });
    } catch (error: unknown) {
      if (
        error instanceof BusinessLogicException &&
        error.errorCode === 'INSUFFICIENT_CREDITS'
      ) {
        throw new InsufficientCreditsException(
          requiredCredits,
          await this.creditsUtilsService.getOrganizationCreditsBalance(
            billingContext.organizationId,
          ),
        );
      }
      throw error;
    }
  }

  private async settleHeldCredits(
    billingContext: MasterPromptBillingContext | undefined,
    hold: TextCreditHold | undefined,
    actualCredits: number,
    description: string,
  ): Promise<void> {
    if (!billingContext || !hold) {
      return;
    }

    await settleTextCredits(this.creditsUtilsService, hold, {
      actualCredits,
      brandId: billingContext.brandId,
      description,
      organizationId: billingContext.organizationId,
      source: ActivitySource.SCRIPT,
      userId: billingContext.userId,
    });
  }

  private async releaseHeldCredits(
    billingContext: MasterPromptBillingContext | undefined,
    hold: TextCreditHold | undefined,
  ): Promise<void> {
    if (!billingContext) {
      return;
    }
    await releaseTextCredits(
      this.creditsUtilsService,
      hold,
      billingContext.organizationId,
    );
  }

  private async getDefaultTextModel() {
    const model = await this.modelsService.findOne({
      key: baseModelKey(DEFAULT_TEXT_MODEL),
    });

    if (!model) {
      throw new Error(
        `Model pricing is not configured for ${DEFAULT_TEXT_MODEL}`,
      );
    }

    return model;
  }
}
