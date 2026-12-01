'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import type { LanguageVersion } from '@website-src/i18n/locale-pages';
import { Check } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';

interface LanguageSwitcherProps {
  /** Accessible name of the control, in the page language. */
  ariaLabel: string;
  className?: string;
  current: MarketingLocale;
  /** Called with the language a visitor picked, before they leave the page. */
  onSelect?: (locale: MarketingLocale) => void;
  /** Every version of this page, the current one included. */
  options: readonly LanguageVersion[];
  /** `menu` is a button with a list under it; `inline` is the list itself. */
  variant?: 'inline' | 'menu';
}

const LazyLanguageMenu = dynamic(() => import('./LanguageMenu'), {
  // Holds the trigger's place so the top bar does not shift when the chunk arrives.
  loading: () => <span aria-hidden="true" className="inline-block h-9 w-16" />,
  ssr: false,
});

/**
 * Lists only the languages the page being read exists in, each a plain link to
 * its own URL: a crawler follows them, and a choice is never made for the
 * visitor.
 */
export default function LanguageSwitcher({
  ariaLabel,
  className,
  current,
  onSelect,
  options,
  variant = 'menu',
}: LanguageSwitcherProps) {
  if (options.length < 2) {
    return null;
  }

  if (variant === 'inline') {
    return (
      <nav aria-label={ariaLabel} className={className}>
        <ul className="flex flex-wrap gap-x-2">
          {options.map((option) => {
            const isCurrent = option.locale === current;

            return (
              <li key={option.locale}>
                <Link
                  aria-current={isCurrent ? 'true' : undefined}
                  className={cn(
                    'flex items-center justify-between gap-6 px-3 py-2 text-sm transition-colors hover:bg-foreground/5',
                    isCurrent
                      ? 'font-semibold text-foreground'
                      : 'text-foreground/70',
                  )}
                  href={option.href}
                  hrefLang={option.locale}
                  lang={option.locale}
                  onClick={() => onSelect?.(option.locale)}
                >
                  {option.label}
                  {isCurrent ? (
                    <Check aria-hidden="true" className="size-4" />
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    );
  }

  return (
    <div className={className}>
      <LazyLanguageMenu
        ariaLabel={ariaLabel}
        current={current}
        onSelect={onSelect}
        options={options}
      />
    </div>
  );
}
