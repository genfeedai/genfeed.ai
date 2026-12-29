import { PublicService } from '@services/external/public.service';
import { cache } from 'react';
import { getPublicBrandBySlug } from '../../creator-loader';

/** The brand and the post, or `null` when either is not public. */
export const getCreatorPost = cache(async (handle: string, id: string) => {
  // Read together: a video on the page waits for this answer. The post names
  // its brand, so another creator's post still reads as missing.
  const [brand, post] = await Promise.all([
    getPublicBrandBySlug(handle),
    PublicService.getInstance().getPublicPost(id),
  ]);
  if (!brand || !post || post.brand?.id !== brand.id) {
    return null;
  }
  return { brand, handle: brand.slug || handle, post };
});
