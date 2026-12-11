'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import SearchField from '@ui/content/search-field/SearchField';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import {
  PageHeaderSlotContext,
  type PageHeaderSlotValue,
} from '@ui/primitives/page-header-slot.context';
import { Switch } from '@ui/primitives/switch';
import { useTranslations } from 'next-intl';
import { type ReactElement, type ReactNode, useMemo, useState } from 'react';
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';

/**
 * The test ids of the two modals, spelled out so a spec's id and the source it
 * asserts against can be found by search.
 */
const MODAL_TEST_IDS = {
  'connectors-modal': {
    headerId: 'connectors-modal-header',
    iconActions: 'connectors-modal-icon-actions',
    menu: 'connectors-modal-menu',
    page: 'connectors-modal-page',
    root: 'connectors-modal',
    titleId: 'connectors-modal-title',
    titleRow: 'connectors-modal-title-row',
  },
  'settings-modal': {
    headerId: 'settings-modal-header',
    iconActions: 'settings-modal-icon-actions',
    menu: 'settings-modal-menu',
    page: 'settings-modal-page',
    root: 'settings-modal',
    titleId: 'settings-modal-title',
    titleRow: 'settings-modal-title-row',
  },
} as const;

type ModalTestId = keyof typeof MODAL_TEST_IDS;

const EMPTY_SLOT: PageHeaderSlotValue = {
  controlsElement: null,
  iconActionsElement: null,
  primaryElement: null,
  secondaryElement: null,
  titleElement: null,
  toolsElement: null,
};

/**
 * The page header slots of a modal. The ref callbacks are stable: a new one on
 * every render would clear and set the slot in a loop.
 */
export function useModalHeaderSlot(): {
  refs: Record<
    keyof PageHeaderSlotValue,
    (element: HTMLElement | null) => void
  >;
  slot: PageHeaderSlotValue;
} {
  const [slot, setSlot] = useState<PageHeaderSlotValue>(EMPTY_SLOT);
  const refs = useMemo(() => {
    const setElement =
      (key: keyof PageHeaderSlotValue) => (element: HTMLElement | null) =>
        setSlot((current) =>
          current[key] === element ? current : { ...current, [key]: element },
        );

    return {
      controlsElement: setElement('controlsElement'),
      iconActionsElement: setElement('iconActionsElement'),
      primaryElement: setElement('primaryElement'),
      secondaryElement: setElement('secondaryElement'),
      titleElement: setElement('titleElement'),
      toolsElement: setElement('toolsElement'),
    };
  }, []);

  return { refs, slot };
}

interface SettingsModalFrameProps {
  /** A panel to the right of the page area (the Connectors detail panel). */
  aside?: ReactNode;
  /** The one scope the modal was opened for: its name, a caption, its picture. */
  context: ModalContextProps;
  /** Fills the page area. */
  children: ReactNode;
  onClose: () => void;
  /** The menu rows, already filtered by `query`. */
  menu: ReactNode;
  onQueryChange: (query: string) => void;
  query: string;
  /** Where the page header's controls render. */
  slot: PageHeaderSlotValue;
  /** The window title: "Settings" or "Connectors". */
  title: string;
  /** Which modal this is; names its test ids. */
  testId: ModalTestId;
}

interface ModalContextProps {
  caption: string;
  imageUrl?: string | null;
  label: string;
  /** Offer the client-side "All organizations" view (organization scope only). */
  offersAllOrganizations?: boolean;
}

/**
 * The context row at the top of the menu: what the modal is about, such as
 * "Shayla Monroe, Brand settings". It is a label, never a switcher: the gear
 * or plug that opened the modal chose the scope, and the app behind the modal
 * never changes. Only "All organizations" is offered here, because it reads
 * every organization without moving the app.
 */
function ModalContext({
  caption,
  imageUrl,
  label,
  offersAllOrganizations = false,
}: ModalContextProps): ReactElement {
  const translate = useTranslations('common.settings.multiOrg');
  const scope = useOptionalModalOrganizationScope();
  const canOfferAll =
    offersAllOrganizations && Boolean(scope?.canUseAllOrganizations);

  return (
    <div className="flex flex-col gap-1" data-testid="modal-context">
      <div className="flex h-10 min-w-0 items-center gap-2.5 px-2">
        <BrandAvatar alt={label} name={label} size="xs" src={imageUrl} />
        <span className="min-w-0 flex-1">
          <span
            className="block truncate text-sm font-medium leading-4 text-foreground"
            data-testid="modal-context-label"
          >
            {label}
          </span>
          <span className="block truncate text-xs leading-4 text-muted-foreground">
            {caption}
          </span>
        </span>
      </div>
      {canOfferAll && scope ? (
        <div className="px-2">
          <Switch
            aria-label={translate('allOrganizationsLabel', {
              count: scope.organizations.length,
            })}
            isChecked={scope.isAllOrganizations}
            label={translate('allOrganizationsLabel', {
              count: scope.organizations.length,
            })}
            onCheckedChange={scope.setAllOrganizations}
            size="sm"
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * The window of the Settings and Connectors modals, shaped like a desktop
 * app's settings: a titled bar, a left column with the scope's name, a search
 * field and the menu, and a quiet page area. Pages keep their own width and
 * padding, so a list is as wide here as on any other page of the app.
 */
export default function SettingsModalFrame({
  aside,
  children,
  context,
  menu,
  onClose,
  onQueryChange,
  query,
  slot,
  testId,
  title,
}: SettingsModalFrameProps): ReactElement {
  const translate = useTranslations('common.appRail');
  const ids = MODAL_TEST_IDS[testId];

  return (
    <Dialog
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        aria-describedby={undefined}
        className="gap-0 overflow-hidden border border-border bg-background p-0 shadow-ambient-lg"
        data-testid={ids.root}
        size="full"
      >
        <DialogHeader
          className="flex h-12 shrink-0 flex-row items-center border-b border-border px-5"
          data-testid={ids.headerId}
        >
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{title}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex overflow-hidden" scrollable={false}>
          <aside
            className="flex w-64 shrink-0 flex-col border-r border-border bg-menu"
            data-testid={ids.menu}
          >
            <div className="flex flex-col gap-2 p-2">
              <ModalContext {...context} />
              <SearchField
                ariaLabel={translate('searchSettings')}
                className="w-full"
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder={translate('searchSettings')}
                value={query}
              />
            </div>
            <nav
              aria-label={title}
              className="min-h-0 flex-1 overflow-y-auto px-2 pb-3"
            >
              {menu}
            </nav>
          </aside>
          <PageHeaderSlotContext.Provider value={slot}>
            <div
              className="flex min-w-0 flex-1 flex-col overflow-hidden"
              data-testid={ids.page}
            >
              {children}
            </div>
          </PageHeaderSlotContext.Provider>
          {aside}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

interface ModalPageHeaderProps {
  /** The open menu row's name: the page title. */
  label: string;
  refs: Record<
    keyof PageHeaderSlotValue,
    (element: HTMLElement | null) => void
  >;
  /** The Connectors trail replaces the title while a page inside a section is open. */
  trail?: ReactNode;
  testId: ModalTestId;
}

/**
 * The top of the page area: the page title with the page's own buttons to its
 * right, then one row for the page's search. A page's own heading stays out of
 * sight (`titleElement` is a screen-reader slot) so the title shows once.
 */
export function ModalPageHeader({
  label,
  refs,
  testId,
  trail,
}: ModalPageHeaderProps): ReactElement {
  const ids = MODAL_TEST_IDS[testId];

  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-[1280px] flex-col gap-3 px-5 pt-6 sm:px-6',
        // While a section shows one of its pages (its crumbs fill the trail),
        // the crumbs take the title's place and the page's search and main
        // button step aside.
        '[&:has([data-modal-trail]>*)_[data-modal-title]]:hidden [&:has([data-modal-trail]>*)_[data-modal-controls]]:hidden',
      )}
      data-testid={ids.titleRow}
    >
      <div className="flex items-center gap-3">
        <div className="sr-only" ref={refs.titleElement} />
        <h1
          className="min-w-0 flex-1 truncate text-xl font-semibold text-foreground"
          data-modal-title=""
          data-testid={ids.titleId}
        >
          {label}
        </h1>
        {trail}
        <div
          className="flex items-center gap-1 empty:hidden"
          data-testid={ids.iconActions}
          ref={refs.iconActionsElement}
        />
        <div
          className="flex items-center gap-2 empty:hidden"
          data-modal-controls=""
          data-testid="page-header-secondary"
          ref={refs.secondaryElement}
        />
        <div
          className="flex items-center gap-2 empty:hidden"
          data-modal-controls=""
          data-testid="page-header-primary"
          ref={refs.primaryElement}
        />
      </div>
      <div
        className="flex items-center gap-2 empty:hidden [&>*]:min-w-0 [&>*]:flex-1"
        data-modal-controls=""
        data-testid="page-header-tools"
        ref={refs.toolsElement}
      />
      <div
        className="flex items-center gap-2 empty:hidden"
        data-modal-controls=""
        data-testid="page-header-controls"
        ref={refs.controlsElement}
      />
    </div>
  );
}
