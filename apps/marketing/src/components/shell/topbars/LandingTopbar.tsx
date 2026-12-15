'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import TopbarLogo from '@ui/topbars/logo/TopbarLogo';
import Link from 'next/link';
import {
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

export interface LandingTopbarProps {
  /** Classes for the bar's inner row, to line it up with a narrower page column. */
  contentClassName?: string;
  /** Without a CTA (and no `primaryAction`) the bar is just the logo. */
  ctaHref?: string;
  ctaLabel?: string;
  /**
   * CSS selector of an in-page CTA. While it is on screen the topbar CTA is
   * hidden unless kept on mobile, because the hero button owns the tap;
   * it appears once the page scrolls past it.
   */
  hideActionWhileVisible?: string;
  /** A fixed consent panel can obscure an intersecting hero on phones. */
  keepMobileAction?: boolean;
  logoHref?: string;
  /**
   * For a page whose hero is the first thing on screen (an event page): the
   * bar has no fill and no border while the page is at the top, so the logo
   * sits over the hero, and takes the solid fill once the page scrolls.
   */
  isTransparentAtTop?: boolean;
  primaryAction?: ReactNode;
  /**
   * Optional second action, opened in the same tab and rendered before the
   * primary CTA from 360px up:
   * most paid traffic lands on a phone, and hiding the sales path below `sm`
   * left those visitors a single choice. Only a 320px screen is too narrow
   * for both buttons, and the primary one wins there.
   */
  secondaryCtaHref?: string;
  secondaryCtaLabel?: string;
}

const subscribeToNothing = () => () => {};
const subscribeToScroll = (onChange: () => void) => {
  window.addEventListener('scroll', onChange, { passive: true });
  return () => window.removeEventListener('scroll', onChange);
};
const getIsScrolled = () => window.scrollY > 8;
const getIsNotScrolled = () => false;

export default function LandingTopbar({
  contentClassName = 'container mx-auto',
  ctaHref,
  ctaLabel,
  hideActionWhileVisible,
  isTransparentAtTop = false,
  keepMobileAction = false,
  logoHref = '/',
  primaryAction,
  secondaryCtaHref,
  secondaryCtaLabel,
}: LandingTopbarProps): React.ReactElement {
  // Start hidden when a selector is given: the hero CTA is the first thing on
  // screen, so the server render matches and the bar does not flash a button.
  const [isInPageCtaVisible, setIsInPageCtaVisible] = useState(
    Boolean(hideActionWhileVisible),
  );

  // use-effect-audit: ignore IntersectionObserver over the in-page call to action
  useEffect(() => {
    if (!hideActionWhileVisible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setIsInPageCtaVisible(false);
      return;
    }
    const target = document.querySelector(hideActionWhileVisible);
    if (!target) {
      setIsInPageCtaVisible(false);
      return;
    }
    const observer = new IntersectionObserver(([entry]) =>
      setIsInPageCtaVisible(entry.isIntersecting),
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hideActionWhileVisible]);

  const isScrolled = useSyncExternalStore(
    isTransparentAtTop ? subscribeToScroll : subscribeToNothing,
    getIsScrolled,
    getIsNotScrolled,
  );

  const isClear = isTransparentAtTop && !isScrolled;

  return (
    <header
      data-site-topbar
      data-clear={isClear ? '' : undefined}
      className={cn(
        'fixed inset-x-0 top-0 z-50 w-full border-b transition-colors duration-200',
        isClear
          ? 'border-transparent bg-transparent'
          : 'border-border bg-background/90 backdrop-blur-2xl',
      )}
    >
      <div
        className={`${contentClassName} flex h-20 items-center justify-between px-6`}
      >
        <TopbarLogo logoHref={logoHref} />

        <div
          className={cn(
            'flex items-center gap-2 transition-[opacity,visibility] duration-200 sm:gap-3',
            keepMobileAction && 'max-md:ml-3',
            isInPageCtaVisible &&
              (keepMobileAction
                ? 'md:invisible md:opacity-0'
                : 'invisible opacity-0'),
          )}
        >
          {secondaryCtaHref && secondaryCtaLabel ? (
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.PUBLIC}
              asChild
              className="h-11 px-2 text-xs tracking-label max-[359px]:hidden sm:px-5 sm:text-sm"
            >
              <Link href={secondaryCtaHref}>{secondaryCtaLabel}</Link>
            </Button>
          ) : null}

          {primaryAction ??
            (ctaHref && ctaLabel ? (
              <Button
                size={ButtonSize.PUBLIC}
                asChild
                className="h-11 px-2 text-xs tracking-label sm:px-5 sm:text-sm"
              >
                <Link
                  href={ctaHref}
                  target={ctaHref.startsWith('/') ? undefined : '_blank'}
                  rel={
                    ctaHref.startsWith('/') ? undefined : 'noopener noreferrer'
                  }
                >
                  {ctaLabel}
                </Link>
              </Button>
            ) : null)}
        </div>
      </div>
    </header>
  );
}
