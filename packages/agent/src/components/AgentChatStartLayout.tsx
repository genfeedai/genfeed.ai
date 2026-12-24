import { cn } from '@helpers/formatting/cn/cn.util';
import PromptBarContainer from '@ui/layout/prompt-bar-container/PromptBarContainer';
import type { ReactElement, ReactNode } from 'react';

interface AgentChatComposerFrameProps {
  children: ReactNode;
  isWide: boolean;
  topContent?: ReactNode;
}

/** The width and place of the prompt bar in an empty conversation. */
export function AgentChatComposerFrame({
  children,
  isWide,
  topContent,
}: AgentChatComposerFrameProps): ReactElement {
  return (
    <PromptBarContainer
      className={cn('mx-auto w-full max-w-2xl', isWide && 'md:max-w-3xl')}
      layoutMode="inflow"
      maxWidth="full"
      topContent={topContent}
      zIndex={60}
    >
      {children}
    </PromptBarContainer>
  );
}

interface AgentChatStartLayoutProps {
  /** The start screen below the prompt. */
  children: ReactNode;
  composer: ReactNode;
  title: string;
}

/** A new thread with a start screen: title, prompt bar, then what to make. */
export function AgentChatStartLayout({
  children,
  composer,
  title,
}: AgentChatStartLayoutProps): ReactElement {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 py-10">
        <h1 className="px-4 text-center text-3xl font-semibold tracking-tight text-foreground md:px-6">
          {title}
        </h1>
        {composer ? <div className="px-4 md:px-6">{composer}</div> : null}
        {children}
      </div>
    </div>
  );
}
