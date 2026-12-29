import { TrendsService } from '@api/collections/trends/services/trends.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import {
  type GeneratedContent,
  type SkillHandler,
  type SkillRunContext,
} from '@api/services/skill-executor/interfaces/skill-executor.interfaces';
import { SkillBrandBriefService } from '@api/services/skill-executor/skill-brand-brief.service';
import { SkillChargeService } from '@api/services/skill-executor/skill-charge.service';
import { ActivitySource } from '@genfeedai/contracts';
import {
  describeCaptionLengthRule,
  getChannelCapability,
} from '@genfeedai/contracts/api-types/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

/**
 * Caption budget for a channel the capability catalog does not describe.
 */
const FALLBACK_CHAR_LIMIT = 2200;

const TRUSTED_TREND_REMIX_MODELS = new Set<string>([
  LLM_DEFAULTS.planning,
  LLM_DEFAULTS.highlighted,
  LLM_DEFAULTS.fastText,
]);

type RemixPackVariantDefinition = {
  angle: string;
  content: string;
  format: string;
  hypothesis: string;
  platform: string;
  type: string;
};

@Traced()
@Injectable()
export class TrendRemixHandler implements SkillHandler {
  constructor(
    private readonly trendsService: TrendsService,
    private readonly llmDispatcherService: LlmDispatcherService,
    private readonly loggerService: LoggerService,
    private readonly skillBrandBriefService: SkillBrandBriefService,
    private readonly skillChargeService: SkillChargeService,
  ) {}

  async execute(
    context: SkillRunContext,
    params: Record<string, unknown>,
  ): Promise<GeneratedContent> {
    const platform =
      typeof params.platform === 'string'
        ? params.platform
        : context.platforms[0];

    const trend = await this.resolveTrend(context, params, platform);

    if (!trend) {
      throw new NotFoundException({
        message:
          'No eligible trend source is available. Choose an existing source and retry.',
      });
    }

    const hashtags = Array.isArray(trend.metadata?.hashtags)
      ? trend.metadata.hashtags.slice(0, 5).join(' ')
      : '';

    const lengthRule = describeCaptionLengthRule(
      getChannelCapability(platform ?? '')?.caption ?? {
        maxLength: FALLBACK_CHAR_LIMIT,
      },
    );
    const tone =
      typeof params.tone === 'string' ? params.tone : 'engaging and authentic';

    const harnessBrief = await this.skillBrandBriefService.resolve(context, {
      contentType: 'post',
      platform,
      topic: trend.topic,
    });

    const systemPrompt = [
      `You are a social media content expert specializing in trend-based content creation.`,
      harnessBrief,
      `Tone: ${tone}.`,
      `Platform: ${platform ?? 'social media'}.`,
      `Your task: create a remix of the given trend that feels native to the platform while matching the brand brief.`,
    ].join('\n\n');

    const userPrompt = [
      `Create a ${platform ?? 'social media'} post that remixes the following trend:`,
      ``,
      `Trend topic: ${trend.topic}`,
      hashtags ? `Trending hashtags: ${hashtags}` : null,
      ``,
      `Requirements:`,
      `- The post must ${lengthRule}`,
      `- Follow the brand brief`,
      `- Keep tone: ${tone}`,
      `- Include 2-3 relevant hashtags naturally`,
      `- Make it platform-native and engaging`,
    ]
      .filter((line): line is string => line !== null)
      .join('\n');

    const model = this.resolveModel(params.model);
    const content = await this.skillChargeService.chargeText(
      context,
      {
        description: `Trend remix: ${trend.topic}`,
        models: [model],
        source: ActivitySource.POST_GENERATION,
      },
      () =>
        this.writeRemix(
          context.organizationId,
          model,
          systemPrompt,
          userPrompt,
        ),
    );

    return {
      confidence: 0.78,
      content,
      metadata: {
        remixPackVariants: this.buildRemixPackVariants(
          trend.topic,
          platform,
          content,
          params,
        ),
        trendId: trend.id,
        trendTopic: trend.topic,
      },
      platforms: context.platforms,
      skillSlug: 'trend-remix',
      type: 'text',
    };
  }

  private async writeRemix(
    organizationId: string,
    model: string,
    systemPrompt: string,
    userPrompt: string,
  ): Promise<string> {
    let content: string | undefined;
    try {
      const response = await this.llmDispatcherService.chatCompletion(
        {
          messages: [
            { content: systemPrompt, role: 'system' },
            { content: userPrompt, role: 'user' },
          ],
          model,
          temperature: 0.8,
        },
        organizationId,
      );

      content = response.choices[0]?.message?.content?.trim();
    } catch (error: unknown) {
      this.loggerService.warn('trend-remix LLM call failed', { error });
    }

    if (!content) {
      throw new ServiceUnavailableException(
        'Trend remix generation failed. Retry the request.',
      );
    }
    return content;
  }

  private async resolveTrend(
    context: SkillRunContext,
    params: Record<string, unknown>,
    platform: string | undefined,
  ) {
    if (typeof params.trendId === 'string') {
      const trend = await this.trendsService.getTrendById(
        params.trendId,
        context.organizationId,
      );

      const trendOrganizationId = (
        trend as unknown as { organizationId?: string | null } | null
      )?.organizationId;
      if (
        trend &&
        trendOrganizationId &&
        trendOrganizationId !== context.organizationId
      ) {
        return null;
      }

      return trend;
    }

    const response = await this.trendsService.getTrendsWithAccessControl(
      context.organizationId,
      context.brandId,
      platform,
    );

    return response.trends[0] ?? null;
  }

  private resolveModel(value: unknown): string {
    if (
      typeof value === 'string' &&
      TRUSTED_TREND_REMIX_MODELS.has(value.trim())
    ) {
      return value.trim();
    }

    return LLM_DEFAULTS.fastText;
  }

  private buildRemixPackVariants(
    trendTopic: string,
    platform: string | undefined,
    primaryContent: string,
    params: Record<string, unknown>,
  ): RemixPackVariantDefinition[] {
    const targetPlatform = platform ?? 'social';
    const angle =
      typeof params.angle === 'string' && params.angle.trim().length > 0
        ? params.angle.trim()
        : `Brand-fit take on ${trendTopic}`;
    const hypothesis =
      typeof params.hypothesis === 'string' &&
      params.hypothesis.trim().length > 0
        ? params.hypothesis.trim()
        : `${trendTopic} can convert when reframed as a concrete operator takeaway.`;

    return [
      {
        angle,
        content: primaryContent,
        format: 'post-thread',
        hypothesis,
        platform: targetPlatform,
        type: 'text',
      },
      {
        angle: `Visual proof point for ${trendTopic}`,
        content: `Create a social image creative that visualizes: ${angle}`,
        format: 'social-image-creative',
        hypothesis:
          'A visual proof point will make the trend easier to understand and share.',
        platform: targetPlatform,
        type: 'image',
      },
      {
        angle: `Short-form hook for ${trendTopic}`,
        content: `Script a 20-30 second short-form video opening with the strongest hook from: ${primaryContent}`,
        format: 'short-form-video-script',
        hypothesis:
          'A fast hook plus one concrete example will outperform a generic trend recap.',
        platform: targetPlatform,
        type: 'video-script',
      },
      {
        angle: `Long-form analysis of ${trendTopic}`,
        content: `Outline an article or newsletter angle that expands this trend into a practical playbook: ${angle}`,
        format: 'article-newsletter-angle',
        hypothesis:
          'A deeper breakdown will capture users who want implementation detail.',
        platform: 'newsletter',
        type: 'article',
      },
      {
        angle: `Follow-up reply for ${trendTopic}`,
        content: `Draft a reply or follow-up derivative that invites discussion around: ${primaryContent}`,
        format: 'follow-up-reply',
        hypothesis:
          'A reply derivative will extend the original idea into a conversation loop.',
        platform: targetPlatform,
        type: 'reply',
      },
    ];
  }
}
