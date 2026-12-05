import { timingSafeEqual } from 'node:crypto';
import { CREATOR_PROFILE_ROUTE_PREFIX } from '@data/creator-routes';
import {
  BRAND_HANDLE_PATTERN,
  creatorProfilePath,
} from '@genfeedai/contracts/constants';
import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const ARTICLE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_ARTICLE_SLUGS = 10;

interface RevalidateBody {
  articleSlugs?: unknown;
  handle?: unknown;
}

function hasValidToken(request: Request): boolean {
  const expected = process.env.GENFEEDAI_REVALIDATE_TOKEN;
  const received = request.headers.get('x-revalidate-token');
  if (!expected || !received) {
    return false;
  }
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return (
    expectedBytes.length === receivedBytes.length &&
    timingSafeEqual(expectedBytes, receivedBytes)
  );
}

function readSlugs(value: unknown): string[] | null {
  if (value === undefined) {
    return [];
  }
  if (
    !Array.isArray(value) ||
    value.length > MAX_ARTICLE_SLUGS ||
    !value.every(
      (slug) => typeof slug === 'string' && ARTICLE_SLUG_PATTERN.test(slug),
    )
  ) {
    return null;
  }
  return value;
}

/**
 * The API calls this when a creator's article is saved, published,
 * unpublished or deleted, so the public pages show it now instead of when
 * their 5-minute cache expires. The pages are served at `/@handle` through
 * rewrites, so the cache entries are the internal `creator-profile` paths.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!process.env.GENFEEDAI_REVALIDATE_TOKEN) {
    return NextResponse.json({ error: 'not_configured' }, { status: 503 });
  }
  if (!hasValidToken(request)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const body = (await request
    .json()
    .catch(() => null)) as RevalidateBody | null;
  const handle = body?.handle;
  const articleSlugs = readSlugs(body?.articleSlugs);
  if (
    typeof handle !== 'string' ||
    !BRAND_HANDLE_PATTERN.test(handle) ||
    articleSlugs === null
  ) {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  const base = `${CREATOR_PROFILE_ROUTE_PREFIX}/${handle}`;
  const paths = [
    base,
    ...articleSlugs.flatMap((slug) => [
      `${base}/articles/${slug}`,
      `${base}/articles/${slug}/markdown`,
    ]),
  ];
  for (const path of paths) {
    revalidatePath(path);
  }

  return NextResponse.json(
    { handle, profile: creatorProfilePath(handle), revalidated: paths },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
