'use client';

import { getAuthFlowHref } from '@app/(public)/auth-callback-url';
import {
  getSignedOutMessageContinuation,
  keepSignedOutMessage,
} from '@genfeedai/agent/stores/signed-out-message.store';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@helpers/formatting/cn/cn.util';
import TopbarLogo from '@ui/topbars/logo/TopbarLogo';
import { useState } from 'react';
import ConsentSlot from '@/components/consent/ConsentSlot';
import { useDesktopWindowChrome } from '@/hooks/ui/use-desktop-window-chrome/use-desktop-window-chrome';
import type { SignedOutShellProps } from './props/signed-out-start.props';
import SignedOutSample from './SignedOutSample';
import SignedOutSidebar from './SignedOutSidebar';
import SignedOutThread from './SignedOutThread';
import SignedOutTopbar from './SignedOutTopbar';

/**
 * The app before an account: the same places as the signed-in shell, filled
 * with labelled samples. It reads no account data and calls no API.
 */
export default function SignedOutShell({ section }: SignedOutShellProps) {
  const [messages, setMessages] = useState<readonly string[]>([]);
  const [draft, setDraft] = useState('');
  const [continuation, setContinuation] = useState<string>(APP_ROUTES.ROOT);
  const { isDesktop, isMacDesktop } = useDesktopWindowChrome();
  const signInHref = getAuthFlowHref(APP_ROUTES.LOGIN, continuation);
  const navigationProps = {
    isDesktop,
    section,
    signInHref,
    signUpHref: getAuthFlowHref(APP_ROUTES.SIGN_UP, continuation),
  };

  function sendMessage(message: string) {
    const nextMessages = [...messages, message];
    const id = keepSignedOutMessage(nextMessages.join('\n\n'));
    setMessages(nextMessages);
    if (id) {
      setContinuation(getSignedOutMessageContinuation(id));
    }
  }

  return (
    <div
      className={cn(
        'flex h-dvh flex-col bg-background text-foreground md:flex-row',
        // Clears the drag strip and the window's traffic lights.
        isMacDesktop && 'pt-8',
      )}
    >
      <SignedOutTopbar {...navigationProps} />
      <aside className="hidden w-70 shrink-0 flex-col border-r border-border bg-menu md:flex">
        <div className="px-4">
          <TopbarLogo logoHref={APP_ROUTES.LOGIN_START} />
        </div>
        <SignedOutSidebar {...navigationProps} />
      </aside>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ConsentSlot />
        <div className="min-h-0 flex-1 overflow-y-auto">
          {section === 'new' ? (
            <SignedOutThread
              draft={draft}
              isDesktop={isDesktop}
              onDraftChange={setDraft}
              messages={messages}
              onSend={sendMessage}
              signInHref={signInHref}
            />
          ) : (
            <SignedOutSample section={section} />
          )}
        </div>
      </main>
    </div>
  );
}
