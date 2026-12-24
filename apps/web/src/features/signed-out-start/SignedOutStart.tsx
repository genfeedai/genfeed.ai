'use client';

import { getAuthFlowHref } from '@app/(public)/auth-callback-url';
import type { ConversationComposerSendOptions } from '@genfeedai/agent/models/conversation-composer.model';
import {
  getSignedOutMessageContinuation,
  keepSignedOutMessage,
} from '@genfeedai/agent/stores/signed-out-message.store';
import { SignedOutScopeContext } from '@genfeedai/auth-client';
import { CommandPaletteProvider } from '@genfeedai/contexts/features/command-palette.provider';
import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import TopbarLogo from '@ui/topbars/logo/TopbarLogo';
import { useRouter } from 'next/navigation';
import { type MouseEvent, useRef, useState } from 'react';
import ConsentSlot from '@/components/consent/ConsentSlot';
import AppLayout from '@/components/layouts/app/AppLayout';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { resolveWorkspaceShellRoute } from '@/lib/workspace-shell/workspace-shell-registry';
import type {
  SignedOutMessage,
  SignedOutStartProps,
} from './props/signed-out-start.props';
import SignedOutSidebar from './SignedOutSidebar';
import SignedOutThread from './SignedOutThread';
import SignedOutTopbar from './SignedOutTopbar';
import { SignedOutAccountContext } from './signed-out-account.context';

// The signed-in page's own breadcrumb. The registry only knows scoped paths; the
// scope in this one is not shown.
const BREADCRUMB = resolveWorkspaceShellRoute(
  createOrganizationAppRoute('signed-out', APP_ROUTES.AGENT.NEW),
)?.breadcrumb;

/** Skills picked from `/` leave the text on send; sign-in needs them back. */
function toMessageText(
  message: string,
  options?: ConversationComposerSendOptions,
): string {
  const skills = options?.requestedSkillSlugs?.map((slug) => `/${slug}`) ?? [];
  return [...skills, message].join(' ');
}

/**
 * The new-thread screen before an account: the app's own shell, prompt and
 * start screen. It reads no account data and calls no API; whatever needs an
 * account leads to sign-in, with the typed message kept. Nothing in it may read
 * the query (`useSearchParams`): that would take the page out of the server's
 * HTML and leave it blank until the code arrives.
 */
export default function SignedOutStart({ techniques }: SignedOutStartProps) {
  const router = useRouter();
  const isDesktop = useIsDesktopClient();
  const [messages, setMessages] = useState<readonly SignedOutMessage[]>([]);
  // A new thread clears the screen; what was sent before it is still kept.
  const [threadStart, setThreadStart] = useState(0);
  const [continuation, setContinuation] = useState<string>(APP_ROUTES.ROOT);
  const draftRef = useRef('');
  const threadMessages = messages.slice(threadStart);

  /** Where sign-in continues, with these words kept. */
  function keep(texts: readonly string[]): string {
    const id = keepSignedOutMessage(texts.join('\n\n'));
    return id ? getSignedOutMessageContinuation(id) : continuation;
  }

  function sendMessage(
    message: string,
    options?: ConversationComposerSendOptions,
  ) {
    const content = toMessageText(message, options);
    const nextMessages = [
      ...messages,
      {
        content,
        createdAt: new Date().toISOString(),
        id: `signed-out-${messages.length}`,
      },
    ];
    draftRef.current = '';
    setMessages(nextMessages);
    setContinuation(keep(nextMessages.map((sent) => sent.content)));
  }

  function openAccountPage(path: string) {
    const draft = draftRef.current.trim();
    const target = draft
      ? keep([...messages.map((sent) => sent.content), draft])
      : continuation;
    router.push(getAuthFlowHref(path, target));
  }

  const signIn = () => openAccountPage(APP_ROUTES.LOGIN);
  const signInHref = getAuthFlowHref(APP_ROUTES.LOGIN, continuation);
  const signUpHref = isDesktop
    ? undefined
    : getAuthFlowHref(APP_ROUTES.SIGN_UP, continuation);

  // A plain click on any way into an account also keeps words that were typed
  // and not sent. A modified click follows the link.
  const keepDraftOnLeave = (event: MouseEvent<HTMLElement>) => {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    const href = event.target.closest('a[href]')?.getAttribute('href');
    if (href === signInHref || (href && href === signUpHref)) {
      event.preventDefault();
      openAccountPage(
        href === signInHref ? APP_ROUTES.LOGIN : APP_ROUTES.SIGN_UP,
      );
    }
  };

  return (
    <SignedOutScopeContext value={true}>
      <SignedOutAccountContext
        value={{
          onSignIn: signIn,
          signInHref,
          signUpHref,
        }}
      >
        {/* Search looks through an account, so it leads to one. */}
        <CommandPaletteProvider onOpen={signIn}>
          <div className="contents" onClickCapture={keepDraftOnLeave}>
            <AppLayout
              bannerComponent={<ConsentSlot />}
              breadcrumb={BREADCRUMB}
              hasShellChrome
              isWorkspaceShell
              lockViewportHeight
              menuComponent={
                <SignedOutSidebar
                  collapsedSidebarWidth={0}
                  isNewThreadOpen={threadMessages.length === 0}
                  onNewThread={() => setThreadStart(messages.length)}
                />
              }
              sidebarHeader={
                <div className="px-4">
                  <TopbarLogo logoHref={APP_ROUTES.LOGIN_START} />
                </div>
              }
              topbarComponent={SignedOutTopbar}
            >
              <SignedOutThread
                messages={threadMessages}
                onDraftChange={(draft) => {
                  draftRef.current = draft;
                }}
                onSend={sendMessage}
                techniques={techniques}
              />
            </AppLayout>
          </div>
        </CommandPaletteProvider>
      </SignedOutAccountContext>
    </SignedOutScopeContext>
  );
}
