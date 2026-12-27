import {
  MODEL_COVER_SLUGS,
  modelSlugFromKey,
} from '@genfeedai/contracts/constants';
import { cdnAsset } from '../cdn/cdn.helper';

/** The model's cover picture, or undefined when it has none. */
export function modelCoverUrl(modelKey?: string | null): string | undefined {
  const slug = modelSlugFromKey(modelKey ?? '');
  return MODEL_COVER_SLUGS.has(slug)
    ? cdnAsset(`/assets/models/${slug}.webp`)
    : undefined;
}
