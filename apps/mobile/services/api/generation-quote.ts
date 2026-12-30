import type { AgentGenerationQuote } from '@genfeedai/contracts/interfaces';
import { apiRequest } from '@/services/api/base-http.service';
import { loadRequestScope } from '@/services/api/request-scope';
import type { ImageRequest } from '@/utils/card-requests';

export interface ImageQuote {
  credits: number;
  /** The model the price is for. */
  model: string;
}

/** The price of an image request, given as JSON so it can key a read. */
export async function fetchImageQuote(
  token: string,
  request: string,
): Promise<{ data: ImageQuote }> {
  const image: ImageRequest = JSON.parse(request);
  const { brandId } = await loadRequestScope(token);
  const quote = await apiRequest<AgentGenerationQuote>(
    token,
    'router/estimate-generation-credits',
    {
      body: {
        aspectRatio: image.aspectRatio,
        autoSelectModel: image.model ? undefined : true,
        brandId,
        category: 'image',
        hasImageInput: (image.references?.length ?? 0) > 0,
        modelKey: image.model,
        outputs: image.outputs,
        prioritize: image.prioritize,
        prompt: image.prompt,
        resolution: image.resolution,
      },
      method: 'POST',
    },
  );
  if (
    !quote.isAvailable ||
    typeof quote.credits !== 'number' ||
    !quote.modelKey
  ) {
    throw new Error(
      quote.unavailableReason || 'The price could not be loaded.',
    );
  }
  return { data: { credits: quote.credits, model: quote.modelKey } };
}
