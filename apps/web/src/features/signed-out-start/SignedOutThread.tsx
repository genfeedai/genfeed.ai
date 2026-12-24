'use client';

import { AgentChatMessageView } from '@genfeedai/agent/components/AgentChatMessageView';
import {
  AgentChatComposerFrame,
  AgentChatStartLayout,
} from '@genfeedai/agent/components/AgentChatStartLayout';
import {
  AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS,
  AGENT_CONVERSATION_SCROLL_CLASS,
  AGENT_CONVERSATION_TRACK_CLASS,
} from '@genfeedai/agent/constants/conversation-layout.constant';
import type { ConversationComposerSendOptions } from '@genfeedai/agent/models/conversation-composer.model';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  ChatAttachment,
  DragHandlers,
} from '@genfeedai/props/ui/attachments.props';
import { cn } from '@helpers/formatting/cn/cn.util';
import PromptBarContainer from '@ui/layout/prompt-bar-container/PromptBarContainer';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { DragEvent } from 'react';
import { AgentStartScreenView } from '@/features/agents/start-screen/AgentStartScreenView';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import type { SignedOutThreadProps } from './props/signed-out-start.props';
import { useSignedOutAccount } from './signed-out-account.context';

// The server renders the prompt bar with the page; the editor behind it is the
// largest part of this screen, so it arrives apart and holds nothing else up.
const AgentChatInput = dynamic(
  () =>
    import('@genfeedai/agent/components/AgentChatInput').then(
      (input) => input.AgentChatInput,
    ),
  {
    loading: () => <Skeleton className="h-[102px] w-full rounded-card" />,
  },
);

const NO_DRAG = { isActive: false };

function doNothing() {}

function getNoAttachments(): ChatAttachment[] {
  return [];
}

function scrollReplyIntoView(reply: HTMLDivElement | null) {
  reply?.scrollIntoView({ block: 'nearest' });
}

/** The agent's new thread and its first messages, up to the sign-in step. */
export default function SignedOutThread({
  messages,
  onDraftChange,
  onSend,
  techniques,
}: SignedOutThreadProps) {
  const t = useTranslations('common.signedOutStart');
  const translateStart = useTranslations('common.agentWorkspace.start');
  const translateChat = useTranslations('agent.fullPage');
  const isDesktop = useIsDesktopClient();
  const { onSignIn, signInHref } = useSignedOutAccount();

  // A dropped or pasted file needs an account, like the attach button.
  const ignoreDrag = (event: DragEvent<HTMLDivElement>) =>
    event.preventDefault();
  const dragHandlers: DragHandlers = {
    onDragEnter: ignoreDrag,
    onDragLeave: ignoreDrag,
    onDragOver: ignoreDrag,
    onDrop: (event) => {
      event.preventDefault();
      onSignIn();
    },
  };
  const composerProps = {
    addFiles: onSignIn,
    clearAllAttachments: doNothing,
    dragHandlers,
    dragState: NO_DRAG,
    getCompletedAttachments: getNoAttachments,
    onAccountNeeded: onSignIn,
    onPromptTextChange: onDraftChange,
    onSend: (
      content: string,
      _mentions?: unknown,
      _attachments?: unknown,
      options?: ConversationComposerSendOptions,
    ) => {
      onSend(content, options);
      return true;
    },
    onStop: doNothing,
    placeholder: translateChat('placeholder'),
    removeAttachment: doNothing,
  };

  if (messages.length === 0) {
    return (
      <AgentChatStartLayout
        composer={
          <AgentChatComposerFrame isWide>
            <AgentChatInput {...composerProps} />
          </AgentChatComposerFrame>
        }
        title={translateStart('title')}
      >
        <AgentStartScreenView
          onSend={onSend}
          quickCreateHref={signInHref}
          techniques={techniques}
        />
      </AgentChatStartLayout>
    );
  }

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className={AGENT_CONVERSATION_SCROLL_CLASS}>
        <div
          className={cn(
            AGENT_CONVERSATION_TRACK_CLASS,
            'grow space-y-1 pt-4 pb-8',
          )}
        >
          <div className="ph-no-capture ph-mask">
            {messages.map((message, index) => (
              <AgentChatMessageView
                key={message.id}
                content={message.content}
                message={{ ...message, role: 'user', threadId: 'signed-out' }}
                messageIndex={index}
              />
            ))}
          </div>
          <div
            key={messages.length}
            ref={scrollReplyIntoView}
            className="flex flex-col gap-3"
          >
            <InlineMessage>{t('notSignedIn')}</InlineMessage>
            <div className="flex flex-wrap gap-2">
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
                withWrapper={false}
              >
                <Link href={signInHref}>{t('signInAndBuy')}</Link>
              </Button>
              {isDesktop ? null : (
                <Button
                  asChild
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                >
                  <a
                    href={DESKTOP_DOWNLOAD_URL}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {t('getMacApp')}
                  </a>
                </Button>
              )}
            </div>
            <InlineMessage role="none" size="xs" tone="muted">
              {t('messageKept')}
            </InlineMessage>
          </div>
        </div>
      </div>
      <div className="relative z-20 shrink-0 bg-background">
        <PromptBarContainer
          className={cn(
            'w-full min-w-0 max-w-full',
            AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS,
          )}
          layoutMode="surface-fixed"
          maxWidth="full"
          zIndex={40}
        >
          <AgentChatInput {...composerProps} />
        </PromptBarContainer>
      </div>
    </div>
  );
}
