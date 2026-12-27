'use client';

import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { createQuoteSelectionStore } from '@genfeedai/agent/utils/quote-selection-store.util';
import { findQuoteBlock } from '@genfeedai/agent/utils/thread-quote.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Quote } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useState,
  useSyncExternalStore,
} from 'react';

type AgentThreadQuoteProps = {
  children: ReactNode;
  /** An archived thread has no composer to quote into. */
  isReadOnly: boolean;
};

const getServerSnapshot = () => null;

/**
 * Lets a person quote the thread: select any text of a message, or double-click
 * a row or paragraph to take all of it, then press Quote. The quote lands in
 * the composer, with the cursor under it.
 */
export function AgentThreadQuote({
  children,
  isReadOnly,
}: AgentThreadQuoteProps): ReactElement {
  const translate = useTranslations('agent.threadView');
  const quoteInComposer = useAgentChatStore((state) => state.quoteInComposer);
  const [store] = useState(createQuoteSelectionStore);
  const selection = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    getServerSnapshot,
  );

  const selectBlock = (event: MouseEvent<HTMLDivElement>) => {
    const block = isReadOnly ? null : findQuoteBlock(event.target);
    if (block) window.getSelection()?.selectAllChildren(block);
  };

  const quote = () => {
    if (!selection) return;
    quoteInComposer(selection.text);
    window.getSelection()?.removeAllRanges();
  };

  return (
    <div className="relative" onDoubleClick={selectBlock} ref={store.setRoot}>
      {children}
      {selection && !isReadOnly ? (
        <Button
          className="absolute z-30 mt-1.5 select-none shadow-dropdown"
          icon={<Quote className="size-3.5" />}
          label={translate('quote')}
          onClick={quote}
          // Pressing it must not clear the selection it quotes.
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.preventDefault()}
          size={ButtonSize.SM}
          style={{ left: Math.max(selection.left, 0), top: selection.top }}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        />
      ) : null}
    </div>
  );
}
