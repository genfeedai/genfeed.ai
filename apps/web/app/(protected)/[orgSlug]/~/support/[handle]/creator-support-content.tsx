'use client';

import Container from '@ui/layout/container/Container';
import { useTranslations } from 'next-intl';
import CreatorArticleUnlockCard from './creator-article-unlock-card';
import CreatorSubscriptionCard from './creator-subscription-card';
import CreatorTipFlow from './creator-tip-flow';

/**
 * Support a creator (#9714): unlock the paid article the reader came from,
 * a paid subscription when offered, and tips.
 */
export default function CreatorSupportContent() {
  const translate = useTranslations('pages.creatorTip');

  return (
    <Container label={translate('pageTitle')}>
      <div className="flex flex-col gap-4">
        <CreatorArticleUnlockCard />
        <CreatorSubscriptionCard />
        <CreatorTipFlow />
      </div>
    </Container>
  );
}
