'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { ICommandPaletteItemProps } from '@genfeedai/contracts/interfaces/ui/command-palette.interface';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Kbd } from '@genfeedai/ui';
import { Button } from '@ui/primitives/button';
import { isValidElement, type ReactNode } from 'react';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';

export function CommandPaletteItem({
  command,
  isSelected,
  onClick,
}: ICommandPaletteItemProps): ReactNode {
  const isDesktop = useIsDesktopClient();
  const IconComponent =
    typeof command.icon === 'function' ? command.icon : null;
  const isStringIcon = typeof command.icon === 'string';

  return (
    <Button
      withWrapper={false}
      variant={ButtonVariant.UNSTYLED}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left transition-colors duration-200',
        'hover:bg-foreground/5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        isSelected && 'bg-foreground/10',
      )}
    >
      {command.icon && (
        <span className="flex-shrink-0 opacity-70">
          {IconComponent ? (
            <IconComponent className="size-5" />
          ) : isStringIcon ? (
            <span className="text-xl">{command.icon as string}</span>
          ) : isValidElement(command.icon) ? (
            <span className="flex size-5 items-center justify-center [&>svg]:size-5">
              {command.icon}
            </span>
          ) : null}
        </span>
      )}

      <div className="flex-1 overflow-hidden">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{command.label}</span>
          {isDesktop && command.shortcut && (
            <div className="ml-auto flex gap-2">
              {command.shortcut.map((key) => (
                <Kbd key={key} variant="muted" size="xs" className="opacity-60">
                  {key}
                </Kbd>
              ))}
            </div>
          )}
        </div>
        {command.description && (
          <p className="truncate opacity-60">{command.description}</p>
        )}
      </div>
    </Button>
  );
}
