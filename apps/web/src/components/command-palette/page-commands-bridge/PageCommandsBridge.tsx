'use client';

import type { ICommand } from '@genfeedai/contracts/interfaces/ui/command-palette.interface';
import {
  type PageCommand,
  PageCommandsContext,
  type PageCommandsValue,
} from '@ui/primitives/page-commands.context';
import { useRouter } from 'next/navigation';
import { type ReactElement, type ReactNode, useMemo, useRef } from 'react';
import { useCommandPalette } from '@/hooks/ui/use-command-palette/use-command-palette';

const PAGE_COMMAND_PRIORITY = 10;

/**
 * Hands pages the way to offer their actions in the command palette. A page
 * (or the shared "..." menu) registers while it is mounted; the commands
 * leave with it and show first, under "On this page".
 */
export function PageCommandsBridge({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  const { registerCommands, unregisterCommands } = useCommandPalette();
  const router = useRouter();
  const navigateRef = useRef<(href: string, isExternal: boolean) => void>(
    () => undefined,
  );
  navigateRef.current = (href, isExternal) => {
    if (isExternal) {
      window.open(href, '_blank', 'noopener,noreferrer');
    } else {
      router.push(href);
    }
  };

  const value = useMemo<PageCommandsValue>(() => {
    const toCommand = (command: PageCommand): ICommand => ({
      action: () => {
        if (command.href !== undefined) {
          navigateRef.current(command.href, command.isExternal === true);
        } else {
          command.run();
        }
      },
      category: 'page',
      icon: isElement(command.icon) ? command.icon : undefined,
      id: `page:${command.id}`,
      keywords: command.keywords,
      label: command.label,
      priority: PAGE_COMMAND_PRIORITY,
    });

    return {
      register: (commands) => {
        const ids = registerCommands(commands.map(toCommand));

        return () => unregisterCommands(ids);
      },
    };
  }, [registerCommands, unregisterCommands]);

  return (
    <PageCommandsContext.Provider value={value}>
      {children}
    </PageCommandsContext.Provider>
  );
}

function isElement(icon: PageCommand['icon']): icon is ReactElement {
  return typeof icon === 'object' && icon !== null && 'type' in icon;
}

export default PageCommandsBridge;
