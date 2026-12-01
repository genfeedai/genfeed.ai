'use client';

import LanguageSwitcher from '@web-components/language/LanguageSwitcher';
import { LANGUAGE_SWITCHER_LABELS } from '@website-src/i18n/copy/language';
import { storeLanguage } from '@website-src/i18n/language-preference';
import { useMarketingLocale } from '@website-src/i18n/locale-context';
import {
  languageVersions,
  splitLocalePath,
} from '@website-src/i18n/locale-pages';
import { usePathname } from 'next/navigation';

/**
 * The switcher for the page being read: its languages are those the page
 * exists in, so a page with no translation shows nothing at all.
 */
export default function PageLanguageSwitcher({
  className,
  variant,
}: {
  className?: string;
  variant?: 'inline' | 'menu';
}) {
  const locale = useMarketingLocale();
  const { path } = splitLocalePath(usePathname());

  return (
    <LanguageSwitcher
      ariaLabel={LANGUAGE_SWITCHER_LABELS[locale]}
      className={className}
      current={locale}
      onSelect={storeLanguage}
      options={languageVersions(path)}
      variant={variant}
    />
  );
}
