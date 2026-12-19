'use client';

import { getAuthFlowHref } from '@app/(public)/auth-callback-url';
import {
  getSignedOutMessageContinuation,
  keepSignedOutMessage,
} from '@genfeedai/agent/stores/signed-out-message.store';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useState } from 'react';
import { useDesktopWindowChrome } from '@/hooks/ui/use-desktop-window-chrome/use-desktop-window-chrome';
import type { SignedOutSection } from './props/signed-out-start.props';
import SignedOutSample from './SignedOutSample';
import SignedOutSidebar from './SignedOutSidebar';
import SignedOutThread from './SignedOutThread';

/**
 * The app before an account: the same places as the signed-in shell, filled
 * with labelled samples. It reads no account data and calls no API.
 */
export default function SignedOutStart() {
  const [section, setSection] = useState<SignedOutSection>('new');
  const [messages, setMessages] = useState<readonly string[]>([]);
  const [continuation, setContinuation] = useState<string>(APP_ROUTES.ROOT);
  const { isDesktop, isMacDesktop } = useDesktopWindowChrome();
  const signInHref = getAuthFlowHref(APP_ROUTES.LOGIN, continuation);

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
      <SignedOutSidebar
        isDesktop={isDesktop}
        onSelect={setSection}
        section={section}
        signInHref={signInHref}
        signUpHref={getAuthFlowHref(APP_ROUTES.SIGN_UP, continuation)}
      />
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        {section === 'new' ? (
          <SignedOutThread
            isDesktop={isDesktop}
            messages={messages}
            onSend={sendMessage}
            signInHref={signInHref}
          />
        ) : (
          <SignedOutSample section={section} />
        )}
      </main>
    </div>
  );
}
