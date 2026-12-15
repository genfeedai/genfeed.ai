'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useMounted } from '@ui/lib/hooks';
import { Button } from '@ui/primitives/button';
import TopbarLogo from '@ui/topbars/logo/TopbarLogo';
import { useChromeCopy } from '@website-src/i18n/locale-context';
import { publicPathname } from '@website-src/i18n/locale-pages';
import { ChevronDown, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ComponentType, ReactNode, SVGProps } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import TopbarPublicDesktopDropdown, {
  type DropdownItemArt,
  type TopbarPublicMegaMenuFooter,
} from './TopbarPublicDesktopDropdown';
import TopbarPublicMobileMenu from './TopbarPublicMobileMenu';
import { isLinkActive } from './topbar-link.helper';

const EMPTY_ARRAY: never[] = [];

interface NavLink {
  href: string;
  label: string;
}

interface DropdownItem {
  art?: DropdownItemArt;
  href: string;
  label: string;
  description?: string;
  icon?: ComponentType<SVGProps<SVGSVGElement> & { className?: string }>;
  group?: string;
}

interface Dropdown {
  label: string;
  items: DropdownItem[];
  /** Rendered under a grouped (full-width) panel only. */
  footer?: TopbarPublicMegaMenuFooter;
}

interface TopbarPublicProps {
  navLinks?: NavLink[];
  dropdowns?: Dropdown[];
  rightContent?: ReactNode;
  /** Account actions shown at the top of the mobile menu. */
  mobileActions?: ReactNode;
  /** Where the logo goes; a translated page points it at its own home. */
  logoHref?: string;
}

interface DropdownPosition {
  top: number;
  left: number;
}

/** Blur the bar reaches once its surface is fully in. */
const SURFACE_BLUR_PX = 24;

/**
 * Distance over which the bar's surface fades in, in pixels.
 *
 * The surface used to snap on at a fixed threshold, which is a hard cut in the
 * corner of the eye on a page that opens on full-bleed video. Ramping it over
 * the first part of a scroll means the glass arrives at the rate the content
 * arrives underneath it — the bar stops being a thing that changes state and
 * becomes a thing that responds.
 */
const SURFACE_RAMP_PX = 160;

const MOBILE_MENU_ID = 'topbar-public-mobile-menu';

/**
 * Drive the bar's surface straight from scroll position.
 *
 * Deliberately not React state: this runs on every scroll event, and a
 * re-render per frame to move one number is work the compositor will not thank
 * us for. The progress lands on a custom property and CSS does the rest.
 *
 * Also deliberately not throttled through requestAnimationFrame. Writing a
 * custom property reads no layout, so there is nothing to batch — and a frame
 * callback never fires at all while the tab is hidden, which leaves the bar
 * stuck at whatever it last painted.
 */
function useSurfaceProgress(
  headerRef: React.RefObject<HTMLElement | null>,
  isForcedOpaque: boolean,
): void {
  // use-effect-audit: ignore scroll listener that writes header styles in the DOM
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;

    let lastProgress: string | null = null;

    const apply = () => {
      const progress = isForcedOpaque
        ? 1
        : Math.min(window.scrollY / SURFACE_RAMP_PX, 1);

      // Past the ramp every scroll event lands on the same value. Re-writing
      // it still invalidates style and re-rasterizes the backdrop blur, which
      // is the most expensive paint on the page on a phone.
      const nextProgress = progress.toFixed(3);
      if (nextProgress === lastProgress) return;
      lastProgress = nextProgress;

      header.style.setProperty('--topbar-surface', nextProgress);
      // The tint reads this custom property straight from CSS, but
      // `backdrop-filter` will not take a calc() over one — the declaration
      // resolves to the fallback and the blur never arrives. Setting the blur
      // outright is the only thing that actually works here.
      header.style.backdropFilter = `blur(${(progress * SURFACE_BLUR_PX).toFixed(1)}px)`;
    };

    apply();
    window.addEventListener('scroll', apply, { passive: true });

    return () => window.removeEventListener('scroll', apply);
  }, [headerRef, isForcedOpaque]);
}

export default function TopbarPublic({
  navLinks = EMPTY_ARRAY,
  dropdowns = EMPTY_ARRAY,
  rightContent,
  mobileActions,
  logoHref = '/',
}: TopbarPublicProps): React.ReactElement {
  const pathname = publicPathname(usePathname());
  const copy = useChromeCopy().topbar;
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [dropdownPosition, setDropdownPosition] = useState<DropdownPosition>({
    left: 0,
    top: 0,
  });
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const closeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useMounted();
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const triggerRefs = useRef<Map<string, HTMLButtonElement> | null>(null);
  if (triggerRefs.current === null) {
    triggerRefs.current = new Map<string, HTMLButtonElement>();
  }
  const triggerRefsMap = triggerRefs.current;

  // The open mobile menu sits under the bar, so the bar needs its ground too.
  useSurfaceProgress(headerRef, Boolean(openDropdown) || isMobileMenuOpen);

  // use-effect-audit: ignore locks body scroll while the mobile menu is open
  useEffect(() => {
    if (isMobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileMenuOpen]);

  const closeMobileMenu = useCallback(() => {
    setIsMobileMenuOpen(false);
  }, []);

  // use-effect-audit: ignore registers an Escape key listener while the menu is open
  useEffect(() => {
    if (!isMobileMenuOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setIsMobileMenuOpen(false);
      menuButtonRef.current?.focus();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isMobileMenuOpen]);

  const handleDropdownOpen = useCallback(
    (label: string) => {
      if (closeTimeoutRef.current) {
        clearTimeout(closeTimeoutRef.current);
        closeTimeoutRef.current = null;
      }
      const trigger = triggerRefsMap.get(label);
      if (trigger) {
        const rect = trigger.getBoundingClientRect();
        setDropdownPosition({
          left: rect.left,
          top: rect.bottom + 8,
        });
      }
      setOpenDropdown(label);
    },
    [triggerRefsMap],
  );

  const handleDropdownClose = useCallback(() => {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
    }
    closeTimeoutRef.current = setTimeout(() => {
      setOpenDropdown(null);
      closeTimeoutRef.current = null;
    }, 140);
  }, []);

  const handleDropdownCloseNow = useCallback(() => {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
    setOpenDropdown(null);
  }, []);

  // use-effect-audit: ignore clears the close timer on unmount
  useEffect(
    () => () => {
      if (closeTimeoutRef.current) {
        clearTimeout(closeTimeoutRef.current);
      }
    },
    [],
  );

  const currentDropdown = dropdowns.find((d) => d.label === openDropdown);

  return (
    <>
      {/*
        At the very top the bar is nothing but its own contents. A page that
        opens on full-bleed media has no seam to cover there, and a tinted,
        blurred strip across the top of it is a band of haze over the first
        thing anyone sees. The surface ramps in with the scroll — at the rate
        content actually starts passing underneath — rather than switching on at
        a threshold. Opening an overlay takes it to full immediately: a mega
        menu needs a ground of its own whether or not the page has moved, and
        that one *is* a state change, so it keeps its transition.
      */}
      <header
        data-site-topbar
        className="fixed inset-x-0 top-0 z-50 w-full border-b border-[hsl(var(--foreground)/calc(var(--topbar-surface,0)*0.12))] bg-[hsl(var(--background)/calc(var(--topbar-surface,0)*0.92))]"
        ref={headerRef}
      >
        <div className="container mx-auto flex items-center justify-between gap-6 h-20 px-6">
          {/* Left: Logo + Nav */}
          <div className="flex shrink-0 items-center gap-8 2xl:gap-12">
            {/* The full nav fills the row; without this the logo gives way. */}
            <div className="shrink-0">
              <TopbarLogo logoHref={logoHref} />
            </div>

            {/* Desktop Navigation */}
            <nav className="hidden lg:block">
              <ul className="flex items-center gap-5 2xl:gap-8">
                {/* Dropdowns */}
                {dropdowns.map((dropdown) => {
                  const isOpen = openDropdown === dropdown.label;
                  const isAnyActive = dropdown.items.some((item) =>
                    isLinkActive(pathname, item.href),
                  );

                  return (
                    <li
                      key={dropdown.label}
                      onMouseEnter={() => handleDropdownOpen(dropdown.label)}
                      onMouseLeave={handleDropdownClose}
                    >
                      <Button
                        ref={(el) => {
                          if (el) {
                            triggerRefsMap.set(dropdown.label, el);
                          }
                        }}
                        type="button"
                        aria-expanded={isOpen}
                        aria-haspopup="menu"
                        variant={ButtonVariant.UNSTYLED}
                        className={cn(
                          'text-xs font-semibold tracking-label uppercase whitespace-nowrap transition-colors inline-flex items-center gap-2 py-2',
                          isAnyActive
                            ? 'text-foreground'
                            : 'text-foreground/60 hover:text-foreground',
                        )}
                        onClick={() => handleDropdownOpen(dropdown.label)}
                      >
                        {dropdown.label}
                        <ChevronDown
                          className={cn(
                            'size-4 transition-transform duration-300 ease-out',
                            isOpen && 'rotate-180',
                          )}
                        />
                      </Button>
                    </li>
                  );
                })}

                {/* Flat Nav Links */}
                {navLinks.map((link) => {
                  const isActive = isLinkActive(pathname, link.href);

                  return (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className={cn(
                          'text-xs font-semibold tracking-label uppercase whitespace-nowrap transition-colors py-2',
                          isActive
                            ? 'text-foreground'
                            : 'text-foreground/60 hover:text-foreground',
                        )}
                      >
                        {link.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          {/* Right: the CTA, then the menu button at the far right. */}
          <div className="flex items-center gap-4">
            {rightContent}

            {/* Menu button until the full nav fits beside the actions (lg). */}
            <div className="lg:hidden">
              <Button
                ref={menuButtonRef}
                type="button"
                onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                variant={ButtonVariant.UNSTYLED}
                className="inline-flex size-11 items-center justify-center transition-colors hover:bg-foreground/5"
                ariaLabel={isMobileMenuOpen ? copy.closeMenu : copy.openMenu}
                aria-controls={MOBILE_MENU_ID}
                aria-expanded={isMobileMenuOpen}
              >
                {isMobileMenuOpen ? (
                  <X className="size-5" />
                ) : (
                  <Menu className="size-5" />
                )}
              </Button>
            </div>
          </div>
        </div>

        <TopbarPublicDesktopDropdown
          mounted={mounted}
          openDropdown={openDropdown}
          currentDropdown={currentDropdown}
          dropdownPosition={dropdownPosition}
          megaMenuFooter={currentDropdown?.footer}
          pathname={pathname}
          onMouseEnterDropdown={() => handleDropdownOpen(openDropdown ?? '')}
          onMouseLeaveDropdown={handleDropdownClose}
          onItemClick={handleDropdownCloseNow}
        />
      </header>

      {/* Mobile Menu Portal */}
      <TopbarPublicMobileMenu
        id={MOBILE_MENU_ID}
        mounted={mounted}
        isMobileMenuOpen={isMobileMenuOpen}
        dropdowns={dropdowns}
        navLinks={navLinks}
        actions={mobileActions}
        pathname={pathname}
        onClose={closeMobileMenu}
      />
    </>
  );
}
