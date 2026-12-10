import { HOME_PROOF_BRANDS } from '@data/home-proof.data';
import { EnvironmentService } from '@services/core/environment.service';
import { PublicService } from '@services/external/public.service';
import { type NextRequest, NextResponse } from 'next/server';

/**
 * The first picture of one of our own public posts, as a redirect to a freshly
 * signed CDN address. With `?picture=avatar` it is the picture of the brand
 * that posted it instead, which is signed the same way and so cannot be held
 * by the page either. The API signs media for about 20 minutes, so the homepage
 * (which is rendered ahead of time) cannot hold those addresses; it points
 * its images here instead, and the redirect is cached for less than the
 * signature lasts.
 */
const POST_ID_PATTERN = /^[a-z0-9]{20,32}$/;
const CDN_HOST = 'cdn.genfeed.ai';
const REDIRECT_CACHE = 'public, max-age=60, s-maxage=300';

interface PostDocument {
  data?: {
    relationships?: {
      brand?: { data?: { id?: string } | null } | null;
      ingredients?: { data?: Array<{ id?: string }> | null } | null;
    } | null;
  } | null;
  included?: Array<{
    attributes?: { category?: string; cdnUrl?: string | null };
    id?: string;
  }>;
}

function notFound(): NextResponse {
  return new NextResponse(null, { status: 404 });
}

function isCdnUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === CDN_HOST;
  } catch {
    return false;
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ postId: string }> },
): Promise<NextResponse> {
  const { postId } = await params;
  if (!POST_ID_PATTERN.test(postId)) {
    return notFound();
  }

  const response = await fetch(
    `${EnvironmentService.apiEndpoint}/public/posts/${postId}`,
    { cache: 'no-store' },
  ).catch(() => null);
  if (!response?.ok) {
    return notFound();
  }
  const document = (await response.json()) as PostDocument;

  const brandId = document.data?.relationships?.brand?.data?.id;
  const brand = HOME_PROOF_BRANDS.find((item) => item.id === brandId);
  if (!brand) {
    return notFound();
  }

  if (request.nextUrl.searchParams.get('picture') === 'avatar') {
    const profile = await PublicService.getInstance()
      .findPublicProfileBySlug(brand.slug)
      .catch(() => null);
    const logo = profile?.logoUrl;
    if (!logo || !isCdnUrl(logo)) {
      return notFound();
    }
    return NextResponse.redirect(logo, {
      headers: { 'Cache-Control': REDIRECT_CACHE },
      status: 302,
    });
  }

  const firstId = document.data?.relationships?.ingredients?.data?.[0]?.id;
  const cover = document.included?.find(
    (item) => item.id === firstId && item.attributes?.category === 'IMAGE',
  );
  const url = cover?.attributes?.cdnUrl;
  if (!url || !isCdnUrl(url)) {
    return notFound();
  }

  return NextResponse.redirect(url, {
    headers: { 'Cache-Control': REDIRECT_CACHE },
    status: 302,
  });
}
