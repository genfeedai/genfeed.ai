'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { useChromeCopy } from '@website-src/i18n/locale-context';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import type { ComponentType, ReactNode, SVGProps } from 'react';
import { createPortal } from 'react-dom';
import type { TopbarPublicMegaMenuFooter } from './TopbarPublicDesktopDropdown';
import { isLinkActive } from './topbar-link.helper';

interface NavLink {
  href: string;
  label: string;
}

interface DropdownItem {
  href: string;
  label: string;
  description?: string;
  icon?: ComponentType<SVGProps<SVGSVGElement> & { className?: string }>;
  group?: string;
}

interface Dropdown {
  label: string;
  items: DropdownItem[];
  footer?: TopbarPublicMegaMenuFooter;
}

type TopbarPublicMobileMenuProps = {
  id: string;
  mounted: boolean;
  isMobileMenuOpen: boolean;
  dropdowns: Dropdown[];
  navLinks: NavLink[];
  /** Account actions (log in, open the app, connect an agent) for small screens. */
  actions?: ReactNode;
  pathname: string | null;
  onClose: () => void;
};

/**
 * The menu is a short index, not the desktop mega menu: each group shows its
 * first few links and a link to its full page, side by side in columns.
 */
const MOBILE_ITEM_LIMIT = 4;

function linkClass(isActive: boolean): string {
  return cn(
    'flex min-h-10 items-center text-sm transition-colors',
    isActive ? 'text-foreground' : 'text-foreground/70 hover:text-foreground',
  );
}

export default function TopbarPublicMobileMenu({
  id,
  mounted,
  isMobileMenuOpen,
  dropdowns,
  navLinks,
  actions,
  pathname,
  onClose,
}: TopbarPublicMobileMenuProps): React.ReactElement | null {
  const copy = useChromeCopy().topbar;

  if (!mounted || !isMobileMenuOpen) {
    return null;
  }

  return createPortal(
    // One layer below the header (`z-50`): the scrim dims the page, not the
    // bar, so the close button and the header CTA stay visible and tappable.
    // ui-guard-allow:overlay -- header dropdown that must keep the bar's close button and CTA tappable, which a modal Dialog makes inert; Escape, focus return and scroll lock live in TopbarPublic
    <div className="lg:hidden fixed inset-0 z-40">
      <Button
        type="button"
        variant={ButtonVariant.UNSTYLED}
        className={
          'absolute inset-0 bg-black/80 backdrop-blur-sm' /* design-system-allow-content-color -- navigation scrim; ui-guard-allow:overlay -- scrim of the header dropdown above */
        }
        onClick={onClose}
        ariaLabel={copy.closeMenu}
        withWrapper={false}
      />

      <div
        className="relative z-10 mt-20 max-h-[calc(100dvh-5rem)] w-full overflow-y-auto overscroll-contain border-b border-border bg-background"
        id={id}
      >
        <nav aria-label={copy.mainNavigation} className="container mx-auto p-6">
          {/*
            The flat links (Pricing) and the account action share the first
            row: they are what a visitor on a phone asks for first.
          */}
          <div className="flex items-center gap-6 border-b border-border pb-4">
            {navLinks.length > 0 && (
              <ul className="flex flex-wrap gap-x-6">
                {navLinks.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className={cn(
                        linkClass(isLinkActive(pathname, link.href)),
                        'font-semibold',
                      )}
                      onClick={onClose}
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {actions}
          </div>

          <ul className="grid grid-cols-2 gap-x-6 gap-y-6 pt-6 sm:grid-cols-4">
            {dropdowns.map((dropdown) => (
              <li key={dropdown.label} className="min-w-0">
                <Text variant="eyebrow" size="xs" className="mb-1 block">
                  {dropdown.label}
                </Text>
                <ul>
                  {dropdown.items.slice(0, MOBILE_ITEM_LIMIT).map((item) => (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={linkClass(isLinkActive(pathname, item.href))}
                        onClick={onClose}
                      >
                        {item.label}
                      </Link>
                    </li>
                  ))}

                  {dropdown.footer && (
                    <li>
                      <Link
                        href={dropdown.footer.href}
                        className={cn(
                          linkClass(false),
                          'gap-1 font-semibold text-foreground',
                        )}
                        onClick={onClose}
                      >
                        {copy.seeAll}
                        <ArrowRight className="size-3.5" />
                      </Link>
                    </li>
                  )}
                </ul>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>,
    document.body,
  );
}
