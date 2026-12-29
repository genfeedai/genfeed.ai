import { buildLlmsIndex } from '@data/llms-text.data';

/**
 * `/llms.txt`, the compact index. A route rather than a file a prebuild step
 * writes to `public/`: the build cache restores `.next` only, so a cached
 * build shipped without that file and the path answered 404.
 */
export const dynamic = 'force-static';
export const revalidate = false;

export function GET(): Response {
  return new Response(buildLlmsIndex(), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
