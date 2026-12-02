import {
  AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS,
  AGENT_CONVERSATION_SCROLL_CLASS,
  AGENT_CONVERSATION_TRACK_CLASS,
} from '@genfeedai/agent/constants/conversation-layout.constant';
import PromptBarContainer from '@ui/layout/prompt-bar-container/PromptBarContainer';
import { Skeleton } from '@ui/primitives/skeleton';
import PromptBarComposer from '@ui/prompt-bars/components/shell/PromptBarComposer';
import PromptBarToolbar from '@ui/prompt-bars/components/toolbar/PromptBarToolbar';
import type { ReactElement } from 'react';

type AgentConversationSkeletonProps = {
  isWideLayout?: boolean;
  title?: string | null;
};

/**
 * Placeholder for a conversation that is still loading. It has the loaded
 * conversation's layout: the transcript scrolls above, and the composer is the
 * column footer in the same max-w-3xl track, so nothing jumps when the thread
 * arrives and the bar never spans the pane.
 */
export function AgentConversationSkeleton({
  title,
}: AgentConversationSkeletonProps): ReactElement {
  return (
    <div
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col"
      data-testid="conversation-skeleton"
    >
      <div className={AGENT_CONVERSATION_SCROLL_CLASS}>
        <div className={`${AGENT_CONVERSATION_TRACK_CLASS} py-5`}>
          <div className="mb-8 px-1">
            {title ? (
              <p className="truncate text-sm font-medium text-foreground/70">
                {title}
              </p>
            ) : (
              <Skeleton className="h-4 w-28 rounded-full" />
            )}
          </div>

          <div className="flex flex-col gap-10 pt-1">
            <div className="flex justify-end">
              <Skeleton className="h-9 w-2/5 rounded-xl" />
            </div>

            <div className="max-w-[40rem] space-y-3">
              <Skeleton className="h-4 w-[78%] rounded-full" />
              <Skeleton className="h-4 w-[74%] rounded-full" />
              <Skeleton className="h-4 w-[60%] rounded-full" />
              <Skeleton className="h-4 w-[66%] rounded-full" />
            </div>
          </div>
        </div>
      </div>

      <div className="relative z-20 shrink-0 bg-background">
        <PromptBarContainer
          className={AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS}
          layoutMode="inflow"
          maxWidth="full"
        >
          <PromptBarComposer>
            <Skeleton className="my-2 h-5 w-28 rounded-full" />
            <PromptBarToolbar
              leading={
                <>
                  <Skeleton className="size-8 rounded-full" />
                  <Skeleton className="h-4 w-40 rounded-full" />
                </>
              }
              trailing={
                <>
                  <Skeleton className="h-4 w-16 rounded-full" />
                  <Skeleton className="size-9 rounded-full" />
                </>
              }
            />
          </PromptBarComposer>
        </PromptBarContainer>
      </div>
    </div>
  );
}
