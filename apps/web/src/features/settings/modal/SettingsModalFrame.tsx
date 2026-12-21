'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import SearchField from '@ui/content/search-field/SearchField';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import {
  PageHeaderSlotContext,
  type PageHeaderSlotValue,
} from '@ui/primitives/page-header-slot.context';
import { Switch } from '@ui/primitives/switch';
import { X } from 'lucide-react';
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
  headerContent?: ReactNode;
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
 * app's settings: one fixed-size window (`size="window"`) whose left column
 * holds the scope's name, a search field and the menu at full height, and
 * whose page area carries the title bar. The window is a raised surface over a
 * light scrim, the menu a lifted column on it. Pages keep their own width and
 * padding, so a list is as wide here as on any other page of the app.
 */
export default function SettingsModalFrame({
  aside,
  children,
  context,
  headerContent,
  menu,
  onClose,
  onQueryChange,
  query,
  slot,
  testId,
  title,
}: SettingsModalFrameProps): ReactElement {
  const translate = useTranslations('common.appRail');
  const iconTranslate = useTranslations('ui.iconLabels');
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
      {/* One grid in DOM order header, menu, page. From md up the menu takes
          the left column at full height and the header sits over the page
          only; below md the three stack, so a phone keeps the close button at
          the top and the menu keeps to the upper part of the window. Only
          classes change, so the open page stays open across a resize. */}
      <DialogContent
        aria-describedby={undefined}
        className="grid grid-rows-[auto_auto_minmax(0,1fr)] gap-0 overflow-hidden bg-muted p-0 md:grid-cols-[16rem_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)]"
        data-testid={ids.root}
        showCloseButton={false}
        size="window"
      >
        <DialogHeader
          className="h-12 min-w-0 flex-row items-center gap-x-3 py-0 pl-5 pr-2 md:col-start-2 md:row-start-1"
          data-testid={ids.headerId}
        >
          <DialogTitle
            className={cn(
              'shrink-0',
              headerContent && 'text-sm font-normal text-muted-foreground',
            )}
          >
            {title}
          </DialogTitle>
          {headerContent}
          <DialogClose asChild>
            <Button
              ariaLabel={iconTranslate('close')}
              className="ml-auto size-8 shrink-0"
              icon={<X className="size-4" />}
              size={ButtonSize.ICON}
              type="button"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </DialogClose>
        </DialogHeader>
        <aside
          className="flex min-h-0 min-w-0 flex-col overflow-hidden border-y border-border bg-gray-alpha-100 max-md:max-h-[35dvh] md:col-start-1 md:row-span-2 md:row-start-1 md:border-y-0 md:border-r"
          data-testid={ids.menu}
        >
          <div className="flex flex-col gap-2 p-2">
            <ModalContext {...context} />
            <SearchField
              ariaLabel={translate(
                testId === 'connectors-modal'
                  ? 'searchConnectors'
                  : 'searchSettings',
              )}
              className="w-full"
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder={translate(
                testId === 'connectors-modal'
                  ? 'searchConnectors'
                  : 'searchSettings',
              )}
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
        <DialogBody
          className="flex min-w-0 overflow-hidden md:col-start-2 md:row-start-2"
          scrollable={false}
        >
          <PageHeaderSlotContext.Provider value={slot}>
            <div
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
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

/** The open page's name and the slot a page may title itself into. */
function ModalPageTitle({
  label,
  refs,
  testId,
}: Pick<ModalPageHeaderProps, 'label' | 'refs' | 'testId'>): ReactElement {
  const ids = MODAL_TEST_IDS[testId];

  return (
    <>
      <div className="sr-only" ref={refs.titleElement} />
      <h1
        className={cn(
          'min-w-0 flex-1 truncate text-foreground max-md:basis-full',
          testId === 'settings-modal'
            ? 'text-sm font-medium'
            : 'text-xl font-semibold',
        )}
        data-modal-title=""
        data-testid={ids.titleId}
      >
        {label}
      </h1>
    </>
  );
}

/**
 * The Settings window header's page crumb: the page's name and nothing else.
 * The page's buttons live in `ModalPageToolbar`, in the page, never here: the
 * header is the window's title and its close button.
 */
export function ModalPageCrumb({
  label,
  refs,
  testId,
}: Pick<ModalPageHeaderProps, 'label' | 'refs' | 'testId'>): ReactElement {
  const ids = MODAL_TEST_IDS[testId];

  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-x-3"
      data-testid={ids.titleRow}
    >
      <ModalPageTitle label={label} refs={refs} testId={testId} />
    </div>
  );
}

/** The Connectors page header: title, trail and the page's buttons on one row. */
export function ModalPageHeading({
  label,
  refs,
  testId,
  trail,
}: ModalPageHeaderProps): ReactElement {
  const ids = MODAL_TEST_IDS[testId];
  // Below md the title takes a line of its own and the page's buttons wrap
  // under it, so a long label never pushes them off the window.
  return (
    <div
      className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2 md:flex-nowrap"
      data-testid={testId === 'settings-modal' ? ids.titleRow : undefined}
    >
      <ModalPageTitle label={label} refs={refs} testId={testId} />
      {trail}
      <div
        className="flex flex-wrap items-center gap-1 empty:hidden"
        data-testid={ids.iconActions}
        ref={refs.iconActionsElement}
      />
      <div
        className="flex flex-wrap items-center gap-2 empty:hidden"
        data-modal-controls=""
        data-testid="page-header-secondary"
        ref={refs.secondaryElement}
      />
      <div
        className="flex flex-wrap items-center gap-2 empty:hidden"
        data-modal-controls=""
        data-testid="page-header-primary"
        ref={refs.primaryElement}
      />
    </div>
  );
}

/**
 * The top of a Settings page: its search and filters on the left, its buttons
 * on the right ("...", secondary actions, the main button last). It sits in the
 * page, under the window header, and takes no room while the page has none.
 */
export function ModalPageToolbar({
  refs,
  testId,
}: Pick<ModalPageHeaderProps, 'refs' | 'testId'>): ReactElement {
  const ids = MODAL_TEST_IDS[testId];

  // The slots are direct children, so the row takes its top padding only while
  // one of them holds something.
  return (
    <div
      className="flex flex-wrap items-center justify-end gap-2 px-5 sm:px-6 has-[>div>*]:pt-5"
      data-testid="page-toolbar"
    >
      <div
        className="flex min-w-0 flex-1 basis-60 flex-wrap items-center gap-2 empty:hidden"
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
      <div
        className="flex flex-wrap items-center gap-1 empty:hidden"
        data-testid={ids.iconActions}
        ref={refs.iconActionsElement}
      />
      <div
        className="flex flex-wrap items-center gap-2 empty:hidden"
        data-testid="page-header-secondary"
        ref={refs.secondaryElement}
      />
      <div
        className="flex flex-wrap items-center gap-2 empty:hidden"
        data-testid="page-header-primary"
        ref={refs.primaryElement}
      />
    </div>
  );
}

export function ModalPageTools({
  refs,
}: Pick<ModalPageHeaderProps, 'refs'>): ReactElement {
  return (
    <>
      <div
        className="flex flex-wrap items-center gap-2 empty:hidden"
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
    </>
  );
}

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
      <ModalPageHeading
        label={label}
        refs={refs}
        testId={testId}
        trail={trail}
      />
      <ModalPageTools refs={refs} />
    </div>
  );
}
