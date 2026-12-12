'use client';

import type { AgentClientCommandBlock } from '@data/agent-clients.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { CopyButton } from '@ui/buttons/CopyButton';
import { Code } from '@ui/primitives/code';
import { Pre } from '@ui/primitives/pre';
import { Text } from '@ui/typography/text';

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
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
        <Text as="p" size="xs" weight="semibold">
          {label}
        </Text>
        <CopyButton
          ariaLabel={copyAriaLabel ?? `Copy ${label}`}
          // The localised copy has no "Copied" word; the check icon says it.
          copiedLabel={copyText}
          label={copyText}
          showLabel
          size={ButtonSize.SM}
          value={value}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
      </div>
      <Pre className="max-h-80 overflow-auto bg-tertiary p-5 text-sm leading-6">
        <Code className="whitespace-pre-wrap bg-transparent text-foreground [overflow-wrap:anywhere]">
          {value}
        </Code>
      </Pre>
    </div>
  );
}
