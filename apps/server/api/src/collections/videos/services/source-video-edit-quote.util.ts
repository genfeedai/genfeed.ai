import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import {
  resolveSourceVideoEdit,
  sourceVideoEditSeconds,
} from '@api/collections/videos/services/source-video-edit.util';
import { runVideoGenerationBrief } from '@api/services/generation-brief';
import type {
  AgentGenerationEstimateService,
  PreparedAgentGenerationQuote,
} from '@api/services/router/agent-generation-estimate.service';
import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

/**
 * Prices one edit of an owned Library video. Ownership and provider limits are
 * checked first, and the edit's own media sets the billable seconds, so the
 * quote is the figure the video pipeline admits.
 */
export const quoteSourceVideoEdit = traced(
  'quoteSourceVideoEdit',
  async (
    services: {
      estimate: Pick<AgentGenerationEstimateService, 'estimateWithSnapshot'>;
      ingredients: Pick<IngredientsService, 'findOne'>;
    },
    input: {
      brandId: string;
      endFrame?: string;
      isDraft?: boolean;
      model: string;
      organizationId: string;
      prompt?: string;
      references: string[];
      resolution?: string;
      sourceVideoId: string;
      videoReferences: string[];
    },
  ): Promise<PreparedAgentGenerationQuote> => {
    const { sourceVideo, inputDuration } = await resolveSourceVideoEdit(
      services.ingredients,
      {
        brandId: input.brandId,
        dto: {
          endFrame: input.endFrame,
          isDraft: input.isDraft,
          references: input.references,
          sourceVideoId: input.sourceVideoId,
          videoReferences: input.videoReferences,
        },
        model: input.model,
        organizationId: input.organizationId,
      },
    );
    const { dispatch } = runVideoGenerationBrief({
      fidelityMode: 'off',
      height: sourceVideo.height,
      model: input.model,
      objective: input.prompt || 'Edit the source video',
      references: input.references.map((assetId) => ({
        assetId,
        role: 'character',
      })),
      resolution: input.resolution,
      sourceVideo,
      surface: 'studio',
      videoReferenceIds: input.videoReferences,
      width: sourceVideo.width,
    });
    if (!dispatch)
      return {
        credits: null,
        isAvailable: false,
        modelKey: null,
        unavailableDetail: 'Source-video edit compilation is unavailable.',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
      };
    return services.estimate.estimateWithSnapshot({
      category: 'video',
      dimensions: { height: sourceVideo.height, width: sourceVideo.width },
      duration: sourceVideoEditSeconds(
        input.model,
        sourceVideo.durationSeconds,
      ),
      modelKey: input.model,
      organizationId: input.organizationId,
      outputs: 1,
      preparedVideo: { inputDuration, providerInput: dispatch },
      resolution:
        typeof dispatch.resolution === 'string'
          ? dispatch.resolution
          : undefined,
    });
  },
);
