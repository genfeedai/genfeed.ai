'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import type { LanguageVersion } from '@website-src/i18n/locale-pages';
import { Check, ChevronDown, Globe } from 'lucide-react';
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

  const renderLink = (option: LanguageVersion, isInMenu: boolean) => {
    const isCurrent = option.locale === current;
    const link = (
      <Link
        aria-current={isCurrent ? 'true' : undefined}
        className={cn(
          'flex items-center justify-between gap-6 text-sm transition-colors',
          isInMenu ? 'w-full' : 'px-3 py-2 hover:bg-foreground/5',
          isCurrent ? 'font-semibold text-foreground' : 'text-foreground/70',
        )}
        href={option.href}
        hrefLang={option.locale}
        lang={option.locale}
        onClick={() => onSelect?.(option.locale)}
      >
        {option.label}
        {isCurrent ? <Check aria-hidden="true" className="size-4" /> : null}
      </Link>
    );

    return isInMenu ? (
      <DropdownMenuItem asChild key={option.locale}>
        {link}
      </DropdownMenuItem>
    ) : (
      <li key={option.locale}>{link}</li>
    );
  };

  if (variant === 'inline') {
    return (
      <nav aria-label={ariaLabel} className={className}>
        <ul className="flex flex-wrap gap-x-2">
          {options.map((option) => renderLink(option, false))}
        </ul>
      </nav>
    );
  }

  return (
    <div className={className}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ariaLabel={ariaLabel}
            className="group inline-flex items-center gap-1.5 py-2 text-xs font-semibold uppercase tracking-label text-foreground/60 transition-colors hover:text-foreground"
            type="button"
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
          >
            <Globe aria-hidden="true" className="size-4" />
            {current}
            <ChevronDown
              aria-hidden="true"
              className="size-3.5 transition-transform duration-300 ease-out group-data-[state=open]:rotate-180"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          {options.map((option) => renderLink(option, true))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
