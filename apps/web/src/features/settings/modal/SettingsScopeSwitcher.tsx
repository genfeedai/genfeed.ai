'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import SwitcherDropdown from '@ui/menus/switcher-dropdown/SwitcherDropdown';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import { ChevronsUpDown } from 'lucide-react';
import type { ReactElement } from 'react';
import type { SettingsScopeContext } from './use-settings-scope';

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
          renderTrigger={() => (
            <Button
              ariaLabel={switcher.ariaLabel}
              className="h-10 w-full min-w-0"
              data-testid="settings-scope-switcher"
              size={ButtonSize.SM}
              textTransform="none"
              type="button"
              variant={ButtonVariant.GHOST}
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
        <div className="flex h-10 w-full min-w-0 items-center gap-2 px-2.5">
          {content}
        </div>
      )}
    </div>
  );
}
