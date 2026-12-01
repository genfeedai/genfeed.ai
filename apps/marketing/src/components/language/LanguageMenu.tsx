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

export interface LanguageMenuProps {
  ariaLabel: string;
  current: MarketingLocale;
  onSelect?: (locale: MarketingLocale) => void;
  options: readonly LanguageVersion[];
}

/**
 * The menu itself. It is loaded after the page, so the dropdown primitive is
 * not part of the first-load JavaScript of every page.
 */
export default function LanguageMenu({
  ariaLabel,
  current,
  onSelect,
  options,
}: LanguageMenuProps) {
  return (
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
        {options.map((option) => {
          const isCurrent = option.locale === current;

          return (
            <DropdownMenuItem asChild key={option.locale}>
              <Link
                aria-current={isCurrent ? 'true' : undefined}
                className={cn(
                  'flex w-full items-center justify-between gap-6 text-sm transition-colors',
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
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
