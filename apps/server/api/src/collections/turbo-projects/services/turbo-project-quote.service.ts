import { randomUUID } from 'node:crypto';
import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import {
  ideaDispatchKey,
  ideaPromptText,
  ideaSpeechText,
  resolveIdeaGenerationParams,
} from '@api/collections/turbo-projects/services/turbo-project-dispatch.util';
import { readTurboProjectIdea } from '@api/collections/turbo-projects/services/turbo-project-idea.util';
import { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import { ByokService } from '@api/services/byok/byok.service';
import { resolveModelByokProvider } from '@api/services/byok/byok-provider-map.util';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { ModelCategory } from '@genfeedai/contracts';
import type {
  ITurboProjectQuote,
  ITurboProjectQuoteLine,
  TurboIdeaFormat,
  TurboProjectBillingMode,
} from '@genfeedai/contracts/interfaces';
import type { TurboProjectItem } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';

/** A quote stays acceptable this long, as Brand Remix quotes do. */
const TURBO_PROJECT_QUOTE_TTL_MS = 15 * 60_000;

type PricedModel = {
  billingMode: TurboProjectBillingMode;
  credits: number;
  model: string;
};

/**
 * Prices idea generation before anything runs (#5463). Image and video ideas
 * resolve the model the generation will use and its price through the same
 * estimator the generation services charge with; avatar ideas are priced per
 * second from their own script and settle to the clip length. A format the
 * organization pays with its own key quotes 0 platform credits.
 */
@Traced()
@Injectable()
export class TurboProjectQuoteService {
  constructor(
    private readonly estimate: AgentGenerationEstimateService,
    private readonly models: ModelRegistrationService,
    private readonly byok: ByokService,
    private readonly avatarGeneration: AvatarVideoGenerationService,
  ) {}

  async build(input: {
    items: Array<{ attempt: number; item: TurboProjectItem }>;
    organizationId: string;
    brandId: string;
    userId: string;
    revision: number;
  }): Promise<ITurboProjectQuote> {
    const pricedByFormat = new Map<TurboIdeaFormat, PricedModel>();
    const items: ITurboProjectQuoteLine[] = [];
    const ideas = input.items.map(({ attempt, item }) => {
      const idea = readTurboProjectIdea(item.idea);
      if (!idea) {
        throw new ConflictException('Only idea items can be quoted.');
      }
      // Only an avatar speaks a script. Name the idea that has none before
      // pricing anything, instead of a generic pricing error mid-quote.
      if (idea.format === 'avatar' && !ideaSpeechText(idea)) {
        throw new BadRequestException(
          `Avatar idea ${item.position + 1} has no script to speak. Add a script or caption before quoting.`,
        );
      }
      return { attempt, idea, item };
    });
    for (const { attempt, idea, item } of ideas) {
      // An avatar is priced by its own script length, so only the other
      // formats share one price per format.
      let priced =
        idea.format === 'avatar' ? undefined : pricedByFormat.get(idea.format);
      if (!priced) {
        priced = await this.priceFormat(
          input.organizationId,
          idea.format,
          ideaPromptText(idea),
          input.brandId,
          input.userId,
        );
        pricedByFormat.set(idea.format, priced);
      }
      items.push({
        attempt,
        billingMode: priced.billingMode,
        credits: priced.credits,
        format: idea.format,
        itemId: item.id,
        key: ideaDispatchKey(item.id, attempt),
        model: priced.model,
      });
    }

    const now = Date.now();
    return {
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + TURBO_PROJECT_QUOTE_TTL_MS).toISOString(),
      id: randomUUID(),
      items,
      revision: input.revision,
      total: items.reduce((sum, line) => sum + line.credits, 0),
    };
  }

  private async priceFormat(
    organizationId: string,
    format: TurboIdeaFormat,
    prompt: string,
    brandId: string,
    userId: string,
  ): Promise<PricedModel> {
    if (format === 'avatar') {
      const price = await this.avatarGeneration.quoteCredits(
        { text: prompt, useIdentity: true },
        { brandId, organizationId, userId },
      );
      return {
        billingMode: price.billingMode,
        credits: price.credits,
        model: price.modelKey,
      };
    }

    const { aspectRatio, duration, height, width } =
      resolveIdeaGenerationParams(format);
    const quote = await this.estimate.estimate({
      aspectRatio,
      brandId,
      dimensions: { height, width },
      ...(duration ? { duration } : {}),
      category: format === 'video' ? ModelCategory.VIDEO : ModelCategory.IMAGE,
      organizationId,
      outputs: 1,
      prompt,
    });
    if (!quote.isAvailable || quote.credits === null || !quote.modelKey) {
      throw new ConflictException(
        `No ${format} model with a valid price is available right now.`,
      );
    }
    const model = await this.models.validateModelForOrg(
      quote.modelKey,
      organizationId,
    );
    const provider = resolveModelByokProvider(quote.modelKey, model?.provider);
    const isByok = provider
      ? await this.byok.isByokActiveForProvider(organizationId, provider)
      : false;
    return {
      billingMode: isByok ? 'byok' : 'platform',
      credits: isByok ? 0 : quote.credits,
      model: quote.modelKey,
    };
  }
}
