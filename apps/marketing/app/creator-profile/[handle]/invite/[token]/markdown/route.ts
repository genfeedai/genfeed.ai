import { buildInviteMarkdown } from '@data/invite-markdown';
import { getInvitePreview } from '@data/invite-preview';
import { creatorInvitePath } from '@genfeedai/contracts/constants';
import type { InviteRouteProps } from '@props/content/invite.props';
import { EnvironmentService } from '@services/core/environment.service';

/**
 * The Markdown copy of a private page, at `/@handle/invite/<token>.md` and at
 * the page itself for a client that asks for `text/markdown` (`next.config.ts`
 * rewrites both here). Read on every request and never stored.
 */
export const dynamic = 'force-dynamic';

/** Agents may read it for their person; it is not for search or training. */
const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Content-Signal': 'ai-train=no, search=no, ai-input=yes',
  'Referrer-Policy': 'no-referrer',
  Vary: 'Accept',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

export async function GET(
  _request: Request,
  { params }: InviteRouteProps,
): Promise<Response> {
  const { handle, token } = await params;
  const preview = await getInvitePreview(handle, token);

  if (!preview) {
    return new Response('Page not found\n', {
      headers: {
        ...PRIVATE_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      status: 404,
    });
  }

  const markdown = buildInviteMarkdown({
    pageUrl: `${EnvironmentService.apps.website}${creatorInvitePath(preview.handle, token)}`,
    preview,
  });

  return new Response(markdown, {
    headers: {
      ...PRIVATE_HEADERS,
      'Content-Type': 'text/markdown; charset=utf-8',
      'X-Markdown-Tokens': String(Math.ceil(markdown.length / 4)),
    },
  });
}
