'use client';

import { CardEmptySize } from '@genfeedai/contracts';
import type {
  ICommand,
  ICommandPaletteProps,
} from '@genfeedai/contracts/interfaces/ui/command-palette.interface';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Kbd } from '@genfeedai/ui';
import Modal from '@ui/modals/modal/Modal';
import { EmptyState } from '@ui/primitives/empty-state';
import { Input } from '@ui/primitives/input';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { CommandPaletteItem } from '@/components/command-palette/command-palette-item/CommandPaletteItem';

export interface CommandPaletteViewProps extends ICommandPaletteProps {
  id: string;
  commands: ICommand[];
  totalCount: number;
  selectedIndex: number;
  query: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onQueryChange: (query: string) => void;
  onSelectCommand: (commandId: string) => void;
}

function CommandGroupHeading({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  return (
    <Text as="div" variant="eyebrow" size="xs" className="px-3 py-2">
      {children}
    </Text>
  );
}

export function CommandPaletteView({
  id,
  commands,
  totalCount,
  selectedIndex,
  query,
  maxResults = 10,
  placeholder = 'Type a command or search…',
  noResultsMessage = 'No commands found',
  className,
  inputRef,
  onClose,
  onQueryChange,
  onSelectCommand,
}: CommandPaletteViewProps): ReactElement {
  const translate = useTranslations('common.commandPalette');
  const displayedCommands = commands.slice(0, maxResults);
  // The service lists the page's commands first, so they are one run at the top.
  const pageCommandCount = displayedCommands.filter(
    (command) => command.category === 'page',
  ).length;

  return (
    <Modal
      id={id}
      onClose={onClose}
      showCloseButton={false}
      modalBoxClassName="max-w-2xl max-h-[calc(100vh-10rem)] p-0"
    >
      <div className={cn('flex h-full flex-col', className)}>
        <div className="flex-shrink-0 border-b border-border p-4">
          <Input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={placeholder}
            className="h-12 text-lg"
          />
        </div>

        <div className="flex-1 min-h-0 max-h-[50vh] overflow-y-auto p-2">
          {displayedCommands.length === 0 ? (
            <EmptyState size={CardEmptySize.SM} title={noResultsMessage} />
          ) : (
            <div>
              {displayedCommands.map((command, index) => (
                <div key={command.id}>
                  {index === 0 && pageCommandCount > 0 && (
                    <CommandGroupHeading>
                      {translate('onThisPage')}
                    </CommandGroupHeading>
                  )}
                  {index === pageCommandCount &&
                    (pageCommandCount > 0 || !query) && (
                      <CommandGroupHeading>
                        {translate('commands')}
                      </CommandGroupHeading>
                    )}
                  <CommandPaletteItem
                    command={command}
                    isSelected={index === selectedIndex}
                    onClick={() => onSelectCommand(command.id)}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex-shrink-0 flex items-center justify-between border-t border-border px-4 py-2 text-xs text-foreground/60">
          <div className="flex gap-4">
            <span>
              <Kbd>↑↓</Kbd> Navigate
            </span>
            <span>
              <Kbd>↵</Kbd> Execute
            </span>
            <span>
              <Kbd>Esc</Kbd> Close
            </span>
          </div>
          <span className="tabular-nums">
            {displayedCommands.length} of {totalCount} commands
          </span>
        </div>
      </div>
    </Modal>
  );
}
