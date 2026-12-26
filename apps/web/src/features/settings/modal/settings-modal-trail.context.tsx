'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import {
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@ui/primitives/breadcrumb';
import { Button } from '@ui/primitives/button';
import { createContext, Fragment, type ReactNode, use } from 'react';
import { createPortal } from 'react-dom';

/** A page inside a settings page, after that page's own crumb ("Connect account"). */
interface SettingsModalCrumb {
  label: string;
}

interface SettingsModalTrailSlot {
  /** Where the header shows the crumbs after "Settings". */
  element: HTMLElement | null;
  /** The open page's name ("Accounts"), the crumb that goes back. */
  sectionLabel: string;
}

const SettingsModalTrailContext = createContext<SettingsModalTrailSlot | null>(
  null,
);

export function SettingsModalTrailProvider({
  children,
  element,
  sectionLabel,
}: SettingsModalTrailSlot & { children: ReactNode }) {
  return (
    <SettingsModalTrailContext value={{ element, sectionLabel }}>
      {children}
    </SettingsModalTrailContext>
  );
}

interface SettingsModalTrailProps {
  /** The pages after the section's crumb; empty on the section's own list. */
  trail: SettingsModalCrumb[];
  /** Back to the section's list, from the section's crumb. */
  onBack: () => void;
}

/**
 * Names what a settings page opened in place of its list (Connect account,
 * one account, a key) in the modal's breadcrumb, and turns the page's own crumb
 * into the way back: never a dialog over the modal. While one is named, the
 * modal hides the page's toolbar. Outside the modal it renders nothing.
 */
export function SettingsModalTrail({ onBack, trail }: SettingsModalTrailProps) {
  const slot = use(SettingsModalTrailContext);

  if (!slot?.element || trail.length === 0) {
    return null;
  }

  return createPortal(
    <>
      <BreadcrumbItem className="min-w-0">
        <BreadcrumbLink asChild>
          <Button
            className="block min-w-0 cursor-pointer truncate"
            onClick={onBack}
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
          >
            {slot.sectionLabel}
          </Button>
        </BreadcrumbLink>
      </BreadcrumbItem>
      {trail.map((crumb) => (
        <Fragment key={crumb.label}>
          <BreadcrumbSeparator>/</BreadcrumbSeparator>
          <BreadcrumbItem className="min-w-0">
            <BreadcrumbPage className="truncate font-medium">
              {crumb.label}
            </BreadcrumbPage>
          </BreadcrumbItem>
        </Fragment>
      ))}
    </>,
    slot.element,
  );
}
