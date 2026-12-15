import { giftPath } from '@data/gift-paths';
import { publicGifts } from '@data/gifts.server';
import HomeAgents from '@web-components/home/_agents';
import HomeAsks from '@web-components/home/_asks';
import HomeCTA from '@web-components/home/_cta';
import HomeFaq from '@web-components/home/_faq';
import HomeFooter from '@web-components/home/_footer';
import HomeHero from '@web-components/home/_hero';
import HomeHow from '@web-components/home/_how';
import HomeLoop from '@web-components/home/_loop';
import HomeMarket from '@web-components/home/_market';
import HomePricing from '@web-components/home/_pricing';
import HomeProduct from '@web-components/home/_product';
import HomeProviders from '@web-components/home/_providers';
import HomeReveal from '@web-components/home/_reveal';
import { HOME_CAMPAIGN_EN } from '@website-src/i18n/copy/home.en';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import type { ReactNode } from 'react';

interface HomeContentProps {
  /** The language of the page; English when absent. */
  locale?: MarketingLocale;
  /** The real-posts section, which loads its data and so is passed in by the page. */
  proof?: ReactNode;
}

export default function HomeContent({
  locale = DEFAULT_MARKETING_LOCALE,
  proof,
}: HomeContentProps) {
  const hub = publicGifts.get(giftPath(locale, 'gifts'));
  const campaign = locale === 'en' ? HOME_CAMPAIGN_EN : undefined;
  return (
    <HomeReveal>
      {!campaign && <HomeHero locale={locale} />}
      <HomeProduct campaign={campaign} locale={locale} />
      <HomeMarket locale={locale} />
      <HomeLoop locale={locale} />
      <HomeAgents locale={locale} />
      <HomeHow locale={locale} />
      <HomeAsks locale={locale} />
      {proof}
      <HomeProviders locale={locale} />
      <HomePricing locale={locale} />
      <HomeFaq locale={locale} />
      <HomeCTA locale={locale} />
      <HomeFooter
        locale={locale}
        giftHub={hub ? { href: hub.path, label: hub.title } : undefined}
      />
    </HomeReveal>
  );
}
