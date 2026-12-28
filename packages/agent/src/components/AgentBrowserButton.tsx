'use client';

import { getDesktopBrowser } from '@genfeedai/agent/hooks/use-desktop-browser';
import {
  useDesktopBrowserPanelStore,
  useIsDesktopBrowserOpen,
} from '@genfeedai/agent/stores/desktop-browser-panel.store';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Globe } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

/** Opens the browser beside the conversation. Genfeed Desktop only. */
export function AgentBrowserButton({
  threadId,
}: {
  threadId?: string;
}): ReactElement | null {
  const translate = useTranslations('agent.browser');
  const isOpen = useIsDesktopBrowserOpen(threadId);
  const setIsOpen = useDesktopBrowserPanelStore((state) => state.setIsOpen);
  if (!getDesktopBrowser()) return null;

  return (
    <Button
      ariaLabel={translate('title')}
      aria-pressed={isOpen}
      data-testid="agent-browser-button"
      icon={<Globe className="size-4" />}
      onClick={() => setIsOpen(!isOpen)}
      size={ButtonSize.SM}
      tooltip={translate(isOpen ? 'hide' : 'show')}
      variant={ButtonVariant.GHOST}
      withWrapper={false}
    />
  );
}
