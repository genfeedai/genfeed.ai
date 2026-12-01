'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import type { LanguageSuggestionCopy } from '@website-src/i18n/copy/language';
import { X } from 'lucide-react';
import Link from 'next/link';

interface LanguageSuggestionBannerProps {
  copy: LanguageSuggestionCopy;
  href: string;
  /** The suggested language, so a screen reader reads the bar in it. */
  locale: string;
  onDismiss: () => void;
  onSwitch: () => void;
}

/**
 * A suggestion, not a redirect: the visitor stays on the page they asked for
 * and chooses. The words are in the suggested language, because that is the
 * language the visitor said they read.
 */
export default function LanguageSuggestionBanner({
  copy,
  href,
  locale,
  onDismiss,
  onSwitch,
}: LanguageSuggestionBannerProps) {
  return (
    <section
      aria-label={copy.message}
      className="fixed inset-x-4 top-24 z-40 mx-auto flex max-w-xl items-center justify-between gap-4 border border-foreground/10 bg-background px-4 py-3 shadow-lg"
      lang={locale}
    >
      <p className="text-sm text-foreground/80">{copy.message}</p>
      <div className="flex shrink-0 items-center gap-2">
        <Link
          className="text-xs font-semibold uppercase tracking-label text-foreground underline underline-offset-4"
          href={href}
          hrefLang={locale}
          onClick={onSwitch}
        >
          {copy.switchLabel}
        </Link>
        <Button
          ariaLabel={copy.dismiss}
          className="inline-flex size-8 items-center justify-center text-foreground/60 transition-colors hover:text-foreground"
          onClick={onDismiss}
          type="button"
          variant={ButtonVariant.UNSTYLED}
        >
          <X aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </section>
  );
}
