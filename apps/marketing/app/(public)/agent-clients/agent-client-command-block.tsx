'use client';

import type { AgentClientCommandBlock } from '@data/agent-clients.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { ClipboardService } from '@services/core/clipboard.service';
import { Button } from '@ui/primitives/button';
import { Code } from '@ui/primitives/code';
import { Pre } from '@ui/primitives/pre';
import { Copy } from 'lucide-react';

/**
 * The words come in as strings. This component reaches the browser on every page
 * that opens the connect dialog, so it must not import the per-language copy.
 */
export default function CommandBlock({
  copyAriaLabel,
  copyText = 'Copy',
  label,
  value,
}: AgentClientCommandBlock & {
  copyAriaLabel?: string;
  copyText?: string;
}): React.ReactElement {

  return (
    <div className="overflow-hidden rounded-lg border border-foreground/10 bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-foreground/10 px-4 py-2">
        <p className="text-xs font-semibold text-foreground/80">{label}</p>
        <Button
          ariaLabel={copyAriaLabel ?? `Copy ${label}`}
          onClick={() => ClipboardService.getInstance().copyToClipboard(value)}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <Copy aria-hidden className="mr-2 size-3.5" />
          {copyText}
        </Button>
      </div>
      <Pre className="max-h-80 overflow-auto bg-background/80 p-5 text-sm leading-6">
        <Code className="whitespace-pre-wrap bg-transparent text-foreground/90 [overflow-wrap:anywhere]">
          {value}
        </Code>
      </Pre>
    </div>
  );
}
