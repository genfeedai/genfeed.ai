'use client';

import { useDesktopWorkspaceFolder } from '@genfeedai/agent/hooks/use-desktop-workspace-folder';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { getWorkspaceFolderName } from '@genfeedai/agent/utils/desktop-workspace-folder.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { PROMPT_BAR_CHIP_CLASS } from '@ui/constants/shell-chrome.constant';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { ChevronsUpDown, Folder } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

const ELECTRON_INVOKE_ERROR_PREFIX =
  /^Error invoking remote method '[^']+': (?:[A-Za-z]*Error: )?/;

/**
 * The project folder next to the runtime picker: where the agent works on this
 * computer and where the files it makes are saved. Desktop only. Choosing a
 * folder does not give the agent access; Desktop asks the first time a turn
 * uses it.
 */
export function AgentWorkspaceFolderControl(): ReactElement | null {
  const translate = useTranslations('agent.workspaceFolder');
  const { folder, setFolder } = useDesktopWorkspaceFolder();
  const [error, setError] = useState<string | null>(null);
  const bridge = getGenfeedDesktopBridge();

  // An older Desktop build has no folder picker.
  if (
    !bridge ||
    typeof bridge.agentRuntime?.chooseWorkspaceFolder !== 'function'
  ) {
    return null;
  }

  const choose = async (): Promise<void> => {
    setError(null);
    try {
      const chosen = await bridge.agentRuntime.chooseWorkspaceFolder();
      if (chosen) {
        setFolder(chosen);
      }
    } catch (failure) {
      setError(
        (failure instanceof Error ? failure.message : String(failure)).replace(
          ELECTRON_INVOKE_ERROR_PREFIX,
          '',
        ),
      );
    }
  };

  return (
    <div
      className="flex min-w-0 flex-col items-start gap-1"
      data-testid="agent-workspace-folder"
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ariaLabel={
              folder
                ? translate('ariaLabel', { folder })
                : translate('noneAriaLabel')
            }
            className={PROMPT_BAR_CHIP_CLASS}
            size={ButtonSize.SM}
            textTransform="none"
            tooltip={folder ? translate('tooltip') : translate('chooseTooltip')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Folder className="size-3.5 text-muted-foreground" />
            <span className="min-w-0 max-w-40 truncate">
              {folder ? getWorkspaceFolderName(folder) : translate('none')}
            </span>
            <ChevronsUpDown className="size-3.5 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-64"
          side="top"
          sideOffset={8}
        >
          {folder ? (
            <SimpleTooltip label={folder}>
              <p className="truncate px-2 py-1.5 font-mono text-2xs text-muted-foreground">
                {folder}
              </p>
            </SimpleTooltip>
          ) : null}
          <DropdownMenuItem onSelect={() => void choose()}>
            {translate('choose')}
          </DropdownMenuItem>
          {folder ? (
            <DropdownMenuItem onSelect={() => setFolder(null)}>
              {translate('clear')}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {error ? (
        <InlineMessage
          size="xs"
          tone="warning"
          className="min-w-0"
          data-testid="agent-workspace-folder-error"
        >
          {error}
        </InlineMessage>
      ) : null}
    </div>
  );
}
