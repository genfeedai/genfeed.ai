'use client';

import type { AgentClientCommandBlock } from '@data/agent-clients.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { ClipboardService } from '@services/core/clipboard.service';
import { Button } from '@ui/primitives/button';
import { Code } from '@ui/primitives/code';
import { Pre } from '@ui/primitives/pre';
import { getAgentClientsCopy } from '@website-src/i18n/copy/agent-clients';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { Copy } from 'lucide-react';

export default function CommandBlock({
  label,
  locale = DEFAULT_MARKETING_LOCALE,
  value,
}: AgentClientCommandBlock & {
  locale?: MarketingLocale;
}): React.ReactElement {
  const { commands } = getAgentClientsCopy(locale);

  return (
    <div className="overflow-hidden rounded-lg border border-foreground/10 bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-foreground/10 px-4 py-2">
        <p className="text-xs font-semibold text-foreground/80">{label}</p>
        <Button
          ariaLabel={commands.copyLabel(label)}
          onClick={() => ClipboardService.getInstance().copyToClipboard(value)}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <Copy aria-hidden className="mr-2 size-3.5" />
          {commands.copy}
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
