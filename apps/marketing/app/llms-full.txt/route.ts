import { buildLlmsFull } from '@data/llms-text.data';
import { getModelPrices } from '@data/model-prices-loader';
import { getPublicModels } from '@public/models/models-loader';

/**
 * `/llms-full.txt`, rendered from the live public model catalog like `/models`
 * so the model list matches what customers can use (inactive, legacy and
 * unpriceable models are already left out by the catalog). The route is
 * cached and regenerates every five minutes. While the API is down the last
 * good file stays; only a build without the API has no model list or prices.
 */
export const revalidate = 300;

export async function GET(): Promise<Response> {
  const [models, prices] = await Promise.all([
    getPublicModels(),
    getModelPrices(),
  ]);

  return new Response(buildLlmsFull(models, prices), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
