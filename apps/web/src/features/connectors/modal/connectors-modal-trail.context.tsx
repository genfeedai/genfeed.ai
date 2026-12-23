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

/** A page inside a section, after the section's own crumb ("Connect account"). */
interface ConnectorsModalCrumb {
  label: string;
}

interface ConnectorsModalTrailSlot {
  /** Where the header shows the crumbs after "Connectors". */
  element: HTMLElement | null;
  /** The open section's name ("Socials"), the crumb that goes back. */
  sectionLabel: string;
}

const ConnectorsModalTrailContext =
  createContext<ConnectorsModalTrailSlot | null>(null);

export function ConnectorsModalTrailProvider({
  children,
  element,
  sectionLabel,
}: ConnectorsModalTrailSlot & { children: ReactNode }) {
  return (
    <ConnectorsModalTrailContext value={{ element, sectionLabel }}>
      {children}
    </ConnectorsModalTrailContext>
  );
}

interface ConnectorsModalTrailProps {
  /** The pages after the section's crumb; empty on the section's own list. */
  trail: ConnectorsModalCrumb[];
  /** Back to the section's list, from the section's crumb. */
  onBack: () => void;
}

/**
 * Names the page a section shows inside the Connectors modal (Connect
 * account, one account, a key) in the modal's breadcrumb, and turns the
 * section's crumb into the way back. A page replaces the section's list:
 * never a dialog over the modal. While a page is named, the modal hides the
 * section's toolbar. Outside the modal it renders nothing.
 */
export function ConnectorsModalTrail({
  onBack,
  trail,
}: ConnectorsModalTrailProps) {
  const slot = use(ConnectorsModalTrailContext);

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
