'use client';

import {
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import {
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogHeaderClose,
  DialogTitle,
} from '@ui/primitives/dialog';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';
import SidebarViewSwitcher from '@/components/sidebar-views/SidebarViewSwitcher';

const EDITABLE_SELECTOR = 'input, textarea, [contenteditable="true"]';

/** Escape in a field leaves the field's edit, not the whole dialog. */
function keepOpenWhileEditing(event: KeyboardEvent): void {
  if (
    event.target instanceof Element &&
    event.target.closest(EDITABLE_SELECTOR)
  ) {
    event.preventDefault();
  }
}

interface ResultDetailsFrameProps {
  children: ReactNode;
  onClose: () => void;
  /** The page that has this result, when there is one to open. */
  page: { href: string; label: string } | null;
  size?: 'lg' | 'xl';
  title: ReactNode;
}

/** The views of the result on screen, under the header. */
function ResultViews(): ReactElement | null {
  const views = useContextSidebar()?.views;
  return views ? (
    <div
      className="flex shrink-0 items-center justify-end border-b border-border px-5 py-1.5"
      data-testid="agent-result-modal-toolbar"
    >
      <SidebarViewSwitcher {...views} />
    </div>
  ) : null;
}

/**
 * The dialog, header and footer every result shares. The details are the
 * panels the app's right sidebar shows, so this stands in for that sidebar.
 */
export default function ResultDetailsFrame({
  children,
  onClose,
  page,
  size = 'lg',
  title,
}: ResultDetailsFrameProps): ReactElement {
  const translate = useTranslations('agent.resultModal');
  const translateIcon = useTranslations('ui.iconLabels');

  return (
    <DialogContent
      aria-describedby={undefined}
      className="gap-0 overflow-hidden p-0"
      data-testid="agent-result-modal"
      onEscapeKeyDown={keepOpenWhileEditing}
      showCloseButton={false}
      size={size}
    >
      <ContextSidebarProvider>
        <DialogHeader className="min-h-12 min-w-0 flex-row items-center gap-3 border-b border-border py-2 pl-5 pr-2">
          <DialogTitle className="min-w-0 flex-1 truncate text-left">
            {title}
          </DialogTitle>
          <DialogHeaderClose ariaLabel={translateIcon('close')} />
        </DialogHeader>
        <ResultViews />
        {/* Panels paint their pinned parts in the page color; here the page is
          the dialog. */}
        <DialogBody className="[--background:var(--popover)]">
          {children}
        </DialogBody>
        <DialogFooter className="flex-row justify-between border-t border-border px-5 py-3 sm:justify-between">
          {page ? (
            <Button asChild variant={ButtonVariant.SECONDARY}>
              <Link href={page.href}>{page.label}</Link>
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={onClose}>{translate('done')}</Button>
        </DialogFooter>
      </ContextSidebarProvider>
    </DialogContent>
  );
}
