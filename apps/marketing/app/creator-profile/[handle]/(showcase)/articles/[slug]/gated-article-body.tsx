'use client';

import { getSupportCreatorHref } from '@data/app-links';
import { ButtonVariant, CardGap, CardPadding } from '@genfeedai/contracts';
import { creatorArticlePath } from '@genfeedai/contracts/constants';
import type {
  ArticleAccessView,
  GatedArticleBodyProps,
} from '@props/content/public-article.props';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { LockKeyhole } from 'lucide-react';
import { useEffect, useState } from 'react';
import ArticleContent from './article-content';
import type { ArticleReferral } from './article-generations';

function paywallMessage(
  handle: string,
  unlockPrice: number | null,
  subscriptionPrice: number | null,
): string {
  const subscribe =
    subscriptionPrice === null
      ? `subscribe to @${handle}`
      : `subscribe to @${handle} for ${subscriptionPrice} credits a month`;
  return unlockPrice === null
    ? `To read it, ${subscribe}.`
    : `Unlock it once for ${unlockPrice} credits, or ${subscribe} to read everything they publish.`;
}

/**
 * A paid article (#9718). Everyone gets the preview the server rendered; a
 * signed-in reader with access (a paying subscriber, an earlier unlock, the
 * members who have the brand) gets the full body, sanitized on the server. Everyone else
 * is sent to the app to unlock the article or subscribe.
 */
export default function GatedArticleBody({
  applyHref,
  articleId,
  generations,
  handle,
  preview,
  slug,
  unlockPriceCredits,
  referralCode,
}: GatedArticleBodyProps & ArticleReferral): React.ReactElement {
  const [view, setView] = useState<ArticleAccessView | null>(null);

  // use-effect-audit: ignore abortable article access check
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const { getSignedInBetterAuthToken } = await import(
        '@genfeedai/auth-client'
      );
      const token = await getSignedInBetterAuthToken({
        signal: controller.signal,
      });
      if (!token) {
        return;
      }
      const response = await fetch(
        `${creatorArticlePath(handle, slug)}/access?articleId=${encodeURIComponent(articleId)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        },
      );
      if (response.ok && !controller.signal.aborted) {
        setView((await response.json()) as ArticleAccessView);
      }
    };
    // A signed-out reader, or a failed check, keeps the preview.
    load().catch(() => undefined);
    return () => controller.abort();
  }, [articleId, handle, slug]);

  const full = view?.full ?? null;
  const price = view ? view.unlockPriceCredits : unlockPriceCredits;
  const isBrandAccessRequired = view?.isBrandAccessRequired ?? false;
  const subscriptionPrice = view?.subscriptionPriceCredits ?? null;

  return (
    <>
      <ArticleContent
        applyHref={full ? applyHref : undefined}
        generations={generations}
        referralCode={referralCode}
        sanitizedHtml={(full ?? preview).html}
        sections={(full ?? preview).sections}
        slug={slug}
      />
      {full ? null : (
        <Card
          aria-label="Paid article"
          as="aside"
          className="mt-8"
          gap={CardGap.LG}
          padding={CardPadding.XL}
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <LockKeyhole className="size-4" aria-hidden="true" />
            {isBrandAccessRequired
              ? 'This article belongs to a brand you do not have'
              : 'The rest of this article is for paying readers'}
          </div>
          <Text as="p" color="muted" size="sm">
            {isBrandAccessRequired
              ? 'Ask an owner or admin of the workspace for access to this brand.'
              : paywallMessage(handle, price, subscriptionPrice)}
          </Text>
          {isBrandAccessRequired ? null : (
            <Button asChild variant={ButtonVariant.DEFAULT} withWrapper={false}>
              <a href={getSupportCreatorHref(handle, articleId)}>
                Keep reading
              </a>
            </Button>
          )}
        </Card>
      )}
    </>
  );
}
