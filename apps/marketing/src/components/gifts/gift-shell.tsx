import type { GiftPage } from '@data/gift-pages';
import { giftTheme } from '@data/gift-palette';
import type { GiftLocale } from '@data/gift-paths';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from '@ui/primitives/breadcrumb';
import { Languages } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { giftLabels, languageNames } from './gift-labels';

export interface GiftShellProps {
  children: ReactNode;
  /** An order page: it leads back to its event and leaves the footer out. */
  isOrder?: boolean;
  page: GiftPage;
}

/**
 * The frame of every gift page: the event's colours, the way back up and the
 * other languages. Its links are plain anchors on purpose: most gift pages
 * carry no analytics, so moving between pages has to load a new document.
 */
export function GiftShell({ children, isOrder = false, page }: GiftShellProps) {
  const { kind, languages, locale, parent, path, slug, title } = page;
  // The Genfeed mark stays on the event. Only the gifts home, which belongs to
  // no event, leads to the homepage.
  const home =
    kind === 'hub' ? '/' : kind === 'recipient' && parent ? parent.path : path;
  const trail = [
    { path: home, title: 'Genfeed' },
    ...(kind === 'recipient' && parent ? [parent] : []),
    ...(isOrder ? [{ path, title }] : []),
  ];
  const translations = isOrder
    ? []
    : Object.entries(languages).filter(
        ([language]) => language !== 'x-default',
      );
  return (
    <div
      className={cn(
        'relative isolate flex min-h-screen flex-col overflow-x-clip bg-background text-foreground [overflow-wrap:anywhere]',
        // Room for the start bar under the footer.
        !isOrder && 'max-md:has-[[data-film-navigation]]:pb-20',
      )}
      data-gift-page
      dir={locale === 'he' || locale === 'ar' ? 'rtl' : 'ltr'}
      lang={locale}
      style={giftTheme(slug)}
    >
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 -z-10 h-[56rem] bg-[radial-gradient(60%_60%_at_75%_25%,var(--gift-halo),transparent)] opacity-60 rtl:-scale-x-100"
      />
      <header className="container mx-auto flex items-start justify-between gap-6 px-6 py-6">
        <Breadcrumb>
          <BreadcrumbList>
            {trail.map(({ path, title }, index) => (
              <Fragment key={title}>
                {index > 0 && (
                  <BreadcrumbSeparator className="rtl:-scale-x-100" />
                )}
                <BreadcrumbItem>
                  <BreadcrumbLink
                    className={
                      index === 0
                        ? 'py-2 font-semibold text-foreground'
                        : 'line-clamp-1 py-2'
                    }
                    href={path}
                  >
                    {title}
                  </BreadcrumbLink>
                </BreadcrumbItem>
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
        {translations.length > 1 && (
          <a
            className="flex shrink-0 items-center gap-2 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
            href="#languages"
          >
            <Languages aria-hidden="true" className="size-4" />
            {languageNames[locale]}
          </a>
        )}
      </header>
      <main className="flex-1">{children}</main>
      {!isOrder && (
        <footer className="container mx-auto mt-auto flex flex-col gap-5 px-6 pb-10 pt-6 text-sm text-muted-foreground md:flex-row md:items-center md:justify-between">
          <a
            className="py-2 font-semibold transition-colors hover:text-foreground"
            href={home}
          >
            Genfeed
          </a>
          {translations.length > 1 && (
            <nav aria-label={giftLabels[locale].languages} id="languages">
              <ul className="flex flex-wrap gap-x-5 gap-y-1">
                {translations.map(([language, url]) => (
                  <li key={language}>
                    <a
                      aria-current={language === locale ? 'page' : undefined}
                      className="block py-2 underline-offset-4 transition-colors hover:text-foreground aria-current:text-foreground aria-current:underline"
                      href={new URL(url).pathname}
                      hrefLang={language}
                      lang={language}
                    >
                      {languageNames[language as GiftLocale]}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </footer>
      )}
    </div>
  );
}
