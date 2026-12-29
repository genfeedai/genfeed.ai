'use client';

import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { extractThreadOutputs } from '@genfeedai/agent/utils/extract-thread-outputs';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo } from 'react';

/**
 * Renders generated variations directly in line with the conversation as
 * compact clickable chips, synced with the right-hand stage
 * (`focusedOutputId`).
 */
const EMPTY_MESSAGES: never[] = [];

export function AgentInlineVariationStrip(): ReactElement | null {
  const translate = useTranslations('agent.variations');
  const messages = useAgentChatStore((s) => s.messages ?? EMPTY_MESSAGES);
  const focusedOutputId = useAgentChatStore((s) => s.focusedOutputId ?? null);
  const setFocusedOutputId = useAgentChatStore((s) => s.setFocusedOutputId);

  const outputs = useMemo(() => extractThreadOutputs(messages), [messages]);

  if (outputs.length === 0) {
    return null;
  }

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 px-4 pb-2"
      data-testid="agent-inline-output-chips"
    >
      {outputs.map((group) => {
        const isFocused =
          focusedOutputId === group.id ||
          group.variants.some((variant) => variant.id === focusedOutputId);
        return (
          <Button
            key={group.id}
            aria-pressed={isFocused}
            onClick={() => setFocusedOutputId(group.id)}
            size={ButtonSize.SM}
            variant={isFocused ? ButtonVariant.SECONDARY : ButtonVariant.GHOST}
            withWrapper={false}
          >
            <span>{group.title}</span>
            <span className="font-mono text-2xs opacity-75">
              {translate('versionAndCount', {
                count: group.variants.length,
                version: group.versionNumber ?? 1,
              })}
            </span>
          </Button>
        );
      })}
    </div>
  );
}
