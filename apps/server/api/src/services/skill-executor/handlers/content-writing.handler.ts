import { GenerateContentDto } from '@api/collections/content-intelligence/dto/generate-content.dto';
import { ContentGeneratorService } from '@api/collections/content-intelligence/services/content-generator.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type {
  GeneratedContent,
  SkillHandler,
  SkillRunContext,
} from '@api/services/skill-executor/interfaces/skill-executor.interfaces';
import { SkillBrandBriefService } from '@api/services/skill-executor/skill-brand-brief.service';
import { SkillChargeService } from '@api/services/skill-executor/skill-charge.service';
import {
  type TextTaskModelScope,
  TextTaskModelService,
} from '@api/services/text-task-model/text-task-model.service';
import {
  ActivitySource,
  ContentIntelligencePlatform,
} from '@genfeedai/contracts';
import { measurePlatformText } from '@genfeedai/contracts/api-types/contracts/platform-text-length.contract';
import {
  describePlatformTextLimit,
  getPlatformTextLimit,
} from '@genfeedai/helpers/content/platform-text-length.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class ContentWritingHandler implements SkillHandler {
  constructor(
    private readonly contentGeneratorService: ContentGeneratorService,
    private readonly llmDispatcherService: LlmDispatcherService,
    private readonly loggerService: LoggerService,
    private readonly skillBrandBriefService: SkillBrandBriefService,
    private readonly skillChargeService: SkillChargeService,
    private readonly textTaskModel: TextTaskModelService,
  ) {}

  async execute(
    context: SkillRunContext,
    params: Record<string, unknown>,
  ): Promise<GeneratedContent> {
    const topic = typeof params.topic === 'string' ? params.topic : '';
    const platform =
      typeof params.platform === 'string'
        ? params.platform
        : context.platforms[0];

    if (!topic) {
      throw new Error('content-writing requires a topic');
    }

    const generationDto: GenerateContentDto = {
      brandId: context.brandId,
      platform: this.mapPlatform(platform),
      topic,
      variationsCount:
        typeof params.variationsCount === 'number' ? params.variationsCount : 1,
    };

    // Both passes write against the composed harness brief; neither runs
    // without it, so a brand with no usable brief fails here, before any spend.
    const harnessBrief = await this.skillBrandBriefService.resolve(context, {
      contentType: 'post',
      platform: generationDto.platform,
      topic,
    });
    const taskModel = {
      brandId: context.brandId,
      organizationId: context.organizationId,
      platform: generationDto.platform,
    };
    const draftModel = await this.findModel(taskModel);
    const rewriteModel = await this.findModel({
      ...taskModel,
      explicit: typeof params.model === 'string' ? params.model : null,
    });

    const { firstDraft, rewritten } = await this.skillChargeService.chargeText(
      context,
      {
        description: `Post: ${topic}`,
        models: [draftModel, rewriteModel].filter(
          (model) => model !== undefined,
        ),
        source: ActivitySource.POST_GENERATION,
      },
      async () => {
        const [firstDraft] =
          await this.contentGeneratorService.generateContentWorkflow(
            context.userId,
            context.organizationId,
            { ...generationDto, model: draftModel },
            true,
          );
        return {
          firstDraft,
          rewritten: rewriteModel
            ? await this.rewrite(
                context.organizationId,
                rewriteModel,
                harnessBrief,
                firstDraft.content,
                generationDto.platform,
              )
            : null,
        };
      },
      // A filled-in template that no model improved is not worth a charge.
      (result) => result.rewritten !== null || !result.firstDraft.isTemplate,
    );

    return {
      confidence: 0.82,
      content: rewritten ?? firstDraft.content,
      metadata: {
        hashtags: firstDraft.hashtags,
        ...(firstDraft.patternId ? { patternId: firstDraft.patternId } : {}),
        patternUsed: firstDraft.patternUsed,
      },
      platforms: context.platforms,
      skillSlug: 'content-writing',
      type: 'text',
    };
  }

  /**
   * The model a pass runs on, or undefined when it has none, for example
   * because it was retired. The draft then falls back to a filled-in template
   * and the rewrite is skipped, so one missing model does not lose the post.
   */
  private async findModel(
    scope: TextTaskModelScope,
  ): Promise<string | undefined> {
    try {
      return await this.textTaskModel.resolve('copywriting', scope);
    } catch (error: unknown) {
      this.loggerService.warn('content-writing has no usable model', { error });
      return undefined;
    }
  }

  /** The draft rewritten to the brand brief, or null to keep the draft. */
  private async rewrite(
    organizationId: string,
    model: string,
    harnessBrief: string,
    draft: string,
    platform: string,
  ): Promise<string | null> {
    try {
      const completion = await this.llmDispatcherService.chatCompletion(
        {
          max_tokens: 1200,
          messages: [
            {
              content: this.buildRewritePrompt(harnessBrief, platform),
              role: 'system',
            },
            { content: draft, role: 'user' },
          ],
          model,
          temperature: 0.7,
        },
        organizationId,
      );

      const rewritten = completion.choices[0]?.message?.content?.trim();
      if (!rewritten) return null;
      if (!this.breaksLimitTheDraftMet(rewritten, draft, platform))
        return rewritten;

      this.loggerService.warn(
        'content-writing rewrite exceeded the platform limit, using base draft',
        { platform },
      );
    } catch (error: unknown) {
      this.loggerService.warn(
        'content-writing refinement failed, using base draft',
        { error },
      );
    }
    return null;
  }

  /**
   * The rewrite writes for the target channel: its length as the channel
   * counts it, and the hook in the first line, so autopilot drafts fit before
   * they reach fan-out.
   */
  private buildRewritePrompt(harnessBrief: string, platform: string): string {
    const lengthRule = describePlatformTextLimit(platform);
    return [
      harnessBrief,
      [
        'Rewrite this content following the brand brief above.',
        `Write it as one ${platform} post${lengthRule ? ` of ${lengthRule}` : ''}.`,
        'Open with a strong hook in the first line.',
        'Return only the post text.',
      ].join(' '),
    ].join('\n\n');
  }

  /** A rewrite never replaces a draft that fit with one that does not. */
  private breaksLimitTheDraftMet(
    rewritten: string,
    draft: string,
    platform: string,
  ): boolean {
    const maxLength = getPlatformTextLimit(platform);
    return (
      maxLength !== undefined &&
      measurePlatformText(rewritten, platform) > maxLength &&
      measurePlatformText(draft, platform) <= maxLength
    );
  }

  private mapPlatform(platform: string): ContentIntelligencePlatform {
    const safePlatform = platform.toLowerCase();

    if (
      safePlatform === ContentIntelligencePlatform.TWITTER ||
      safePlatform === ContentIntelligencePlatform.LINKEDIN ||
      safePlatform === ContentIntelligencePlatform.INSTAGRAM ||
      safePlatform === ContentIntelligencePlatform.TIKTOK
    ) {
      return safePlatform;
    }

    return ContentIntelligencePlatform.INSTAGRAM;
  }
}
