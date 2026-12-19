'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@ui/primitives/dialog';
import TopbarLogo from '@ui/topbars/logo/TopbarLogo';
import { Menu } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import type { SignedOutNavigationProps } from './props/signed-out-start.props';
import SignedOutAccountLinks from './SignedOutAccountLinks';
import SignedOutSidebar from './SignedOutSidebar';

/** Tailwind `md`: the width where the inline sidebar replaces the drawer. */
const INLINE_SIDEBAR_QUERY = '(min-width: 48rem)';

function subscribeInlineSidebar(onChange: () => void): () => void {
  const query = window.matchMedia(INLINE_SIDEBAR_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** On a phone, the sidebar opens from here; signing in never needs the menu. */
export default function SignedOutTopbar(props: SignedOutNavigationProps) {
  const t = useTranslations('common.signedOutStart');
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const isSidebarInline = useSyncExternalStore(
    subscribeInlineSidebar,
    () => window.matchMedia(INLINE_SIDEBAR_QUERY).matches,
    () => true,
  );

  return (
    <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1 md:hidden">
      <Dialog
        onOpenChange={setIsMenuOpen}
        open={isMenuOpen && !isSidebarInline}
      >
        <DialogTrigger asChild>
          <Button
            ariaLabel={t('menu')}
            className="size-8"
            size={ButtonSize.ICON}
            type="button"
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Menu aria-hidden="true" className="size-4" />
          </Button>
        </DialogTrigger>
        <DialogContent
          aria-describedby={undefined}
          className="w-70 max-w-[85vw] border-r border-border bg-gray-100 p-0 pt-12 md:hidden"
          placement="left"
        >
          <DialogTitle className="sr-only">{t('menu')}</DialogTitle>
          <DialogBody scrollable={false}>
            <SignedOutSidebar
              {...props}
              onNavigate={() => setIsMenuOpen(false)}
            />
          </DialogBody>
        </DialogContent>
      </Dialog>
      <TopbarLogo logoHref={APP_ROUTES.LOGIN_START} />
      <div className="ml-auto flex items-center gap-2">
        <SignedOutAccountLinks
          isDesktop={props.isDesktop}
          signInHref={props.signInHref}
          signUpHref={props.signUpHref}
        />
      </div>
    </header>
  );
}
