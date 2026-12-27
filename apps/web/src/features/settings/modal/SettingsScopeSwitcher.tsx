'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import SwitcherDropdown from '@ui/menus/switcher-dropdown/SwitcherDropdown';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { ChevronsUpDown } from 'lucide-react';
import type { ReactElement } from 'react';
import type { SettingsScopeContext } from './use-settings-scope';

const ROW_CLASS = 'flex h-10 w-full min-w-0 items-center gap-2.5 px-2';

/**
 * The top of the menu: the organization, brand or account the window is about,
 * such as "Shayla Monroe, Brand settings". Where there is another to go to it
 * is a dropdown, the same one for organizations and brands; otherwise a label.
 */
export default function SettingsScopeSwitcher({
  caption,
  imageUrl,
  isSwitching,
  label,
  switcher,
}: SettingsScopeContext): ReactElement {
  const content = (
    <>
      <BrandAvatar alt="" name={label} size="xs" src={imageUrl} />
      <span className="min-w-0 flex-1 text-left">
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
    </>
  );

  return (
    <div data-testid="modal-context">
      {switcher ? (
        <SwitcherDropdown
          hasSearch
          isDisabled={isSwitching}
          minWidth={240}
          onImageError={switcher.onImageError}
          onSelect={switcher.onSelect}
          items={switcher.items}
          renderTrigger={({ isOpen }) => (
            <Button
              ariaLabel={switcher.ariaLabel}
              className={cn(
                ROW_CLASS,
                'cursor-pointer rounded-md hover:bg-foreground/5',
                isOpen && 'bg-foreground/5',
                isSwitching && 'cursor-not-allowed opacity-50',
                SHELL_CHROME_FOCUS_CLASS,
              )}
              data-testid="settings-scope-switcher"
              textTransform="none"
              type="button"
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            >
              {content}
              <ChevronsUpDown
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            </Button>
          )}
          searchPlaceholder={switcher.searchPlaceholder}
        />
      ) : (
        <div className={ROW_CLASS}>{content}</div>
      )}
    </div>
  );
}
