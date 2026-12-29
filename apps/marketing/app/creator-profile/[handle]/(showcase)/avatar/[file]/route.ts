import { getPublicBrandBySlug } from '@creator/(showcase)/creator-loader';
import { BRAND_AVATAR_WIDTH } from '@data/brand-avatar';
import { isTrustedMediaSource } from '@data/post-media-rendition';
import { webpRenditionResponse } from '@data/webp-rendition';

interface CreatorAvatarRouteProps {
  params: Promise<{ file: string; handle: string }>;
}

/**
 * A public brand's logo at a permanent address: `/@handle/avatar/<logo>.webp`.
 * It only serves the logo the public brand shows now.
 */
export async function GET(
  _request: Request,
  { params }: CreatorAvatarRouteProps,
): Promise<Response> {
  const { file, handle } = await params;
  const brand = await getPublicBrandBySlug(handle);
  const url = brand?.logoUrl;
  if (!url || file !== `${brand.logo?.id}.webp` || !isTrustedMediaSource(url)) {
    return new Response('Image not found\n', {
      headers: {
        'Cache-Control': 'public, max-age=60',
        'Content-Type': 'text/plain; charset=utf-8',
      },
      status: 404,
    });
  }

  return await webpRenditionResponse(url, BRAND_AVATAR_WIDTH);
}
