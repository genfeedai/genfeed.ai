import PublicLayout from '@public/layout';
import { getChromeCopy } from '@website-src/i18n/copy/chrome';
import { MarketingLocaleProvider } from '@website-src/i18n/locale-context';
import { isLocalizedMarketingLocale } from '@website-src/i18n/marketing-locales';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

interface LocaleLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

/**
 * The root layout owns `<html>` and always says `en`, so the language of the
 * page is declared on its own wrapper (WCAG 3.1.2). A search engine reads the
 * language from the visible text, not from this attribute.
 */
export default async function LocaleLayout({
  children,
  params,
}: LocaleLayoutProps) {
  const { locale } = await params;
  if (!isLocalizedMarketingLocale(locale)) {
    notFound();
  }

  return (
    <MarketingLocaleProvider chrome={getChromeCopy(locale)} locale={locale}>
      <div className="contents" lang={locale}>
        <PublicLayout>{children}</PublicLayout>
      </div>
    </MarketingLocaleProvider>
  );
}
