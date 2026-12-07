'use client';

import {
  ButtonSize,
  ButtonVariant,
  DropdownDirection,
} from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { PromptDropdownProps } from '@genfeedai/props/prompts/prompt-dropdown.props';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { Clipboard, Copy, RefreshCw } from 'lucide-react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { useState } from 'react';

export default function DropdownPrompt({
  promptText,
  onCopy,
  onReprompt,
  direction = DropdownDirection.UP,
  className,
  isDisabled = false,
}: PromptDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);

  if (!promptText) {
    return null;
  }

  const handleCopyPrompt = (event?: ReactMouseEvent) => {
    event?.stopPropagation();
    void ClipboardService.getInstance().copyToClipboard(promptText);
    onCopy?.(promptText);
    setIsOpen(false);
  };

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button
          withWrapper={false}
          variant={ButtonVariant.UNSTYLED}
          isDisabled={isDisabled}
          className={cn(
            className,
            isDisabled && 'opacity-50 cursor-not-allowed',
          )}
          tooltip="Prompt"
          tooltipPosition="top"
          ariaLabel="View prompt"
        >
          <Clipboard aria-hidden="true" className="size-4" />
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        collisionPadding={8}
        data-dropdown="true"
        side={direction === DropdownDirection.UP ? 'top' : 'bottom'}
        sideOffset={8}
        className="w-80 p-0"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <div className="text-2xs font-medium uppercase tracking-label text-muted-foreground">
            Prompt
          </div>
          <div className="flex items-center gap-1">
            {onReprompt && (
              <Button
                withWrapper={false}
                variant={ButtonVariant.GHOST}
                size={ButtonSize.ICON}
                ariaLabel="Regenerate"
                tooltip="Regenerate with same settings"
                tooltipPosition="top"
                onClick={(event) => {
                  event.stopPropagation();
                  onReprompt();
                  setIsOpen(false);
                }}
              >
                <RefreshCw aria-hidden="true" className="size-4" />
              </Button>
            )}

            <Button
              withWrapper={false}
              variant={ButtonVariant.GHOST}
              size={ButtonSize.ICON}
              onClick={handleCopyPrompt}
              ariaLabel="Copy prompt"
              tooltip="Copy prompt"
              tooltipPosition="top"
            >
              <Copy aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>

        <div className="p-3">
          <Button
            onClick={handleCopyPrompt}
            className="w-full justify-start whitespace-pre-wrap break-words rounded-md p-2 text-left text-xs leading-relaxed text-foreground transition-colors hover:bg-hover select-all"
            textTransform="none"
            tooltip="Click to copy"
            tooltipPosition="bottom"
            type="button"
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
          >
            {promptText}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
