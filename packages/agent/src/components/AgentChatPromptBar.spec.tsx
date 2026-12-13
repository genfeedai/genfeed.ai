import { AgentChatPromptBar } from '@genfeedai/agent/components/AgentChatPromptBar';
import { AgentGenerationReviewDockContext } from '@genfeedai/agent/components/AgentGenerationReviewDockContext';
import type {
  AgentInputRequest,
  AgentProposedPlan,
} from '@genfeedai/agent/models/agent-chat.model';
import {
  fireEvent,
  type RenderResult,
  render,
  screen,
} from '@testing-library/react';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@genfeedai/agent/components/AgentChatInput', () => ({
  AgentChatInput: (props: {
    disabled?: boolean;
    isTopAttached?: boolean;
    placeholder?: string;
    showStop?: boolean;
    willQueueFollowUp?: boolean;
  }) => (
    <div
      data-disabled={props.disabled ? 'true' : 'false'}
      data-placeholder={props.placeholder}
      data-show-stop={props.showStop ? 'true' : 'false'}
      data-testid="chat-input"
      data-top-attached={props.isTopAttached ? 'true' : 'false'}
      data-will-queue={props.willQueueFollowUp ? 'true' : 'false'}
    />
  ),
}));

const { hasRenderableComposerTasksMock } = vi.hoisted(() => ({
  hasRenderableComposerTasksMock: vi.fn(() => false),
}));

vi.mock('@genfeedai/agent/components/AgentComposerStatusStack', () => ({
  AgentComposerStatusStack: () => null,
  hasRenderableComposerTasks: hasRenderableComposerTasksMock,
}));

const { composerShellMock } = vi.hoisted(() => ({
  composerShellMock: vi.fn((): { placement: 'dock' } | null => null),
}));

vi.mock('@genfeedai/agent/components/ConversationComposerShellContext', () => ({
  useConversationComposerShell: composerShellMock,
}));

type PromptBarExtras = Partial<{
  followUps: Array<{
    content: string;
    createdAt: string;
    id: string;
    status: 'queued' | 'sending' | 'failed';
    threadId: string | null;
  }>;
  error: string | null;
  socketConnectionState: 'connected' | 'reconnecting';
  isBusy: boolean;
  isRunActive: boolean;
  latestProposedPlan: AgentProposedPlan;
  onSend: ComponentProps<typeof AgentChatPromptBar>['onSend'];
  onMoveFollowUp: () => void;
  onRemoveFollowUp: () => void;
  onSendFollowUpNow: () => void;
  pendingInputRequest: AgentInputRequest | null;
  promptBarSuggestions: ReactNode;
  reviewDockElement: HTMLElement;
}>;

function buildPromptBar(
  isReadOnly: boolean,
  extras: PromptBarExtras,
): ReactElement {
  return (
    <AgentGenerationReviewDockContext.Provider
      value={{
        activeActionId: null,
        dockElement: extras.reviewDockElement ?? null,
      }}
    >
      <AgentChatPromptBar
        activeWorkEvent={null}
        workEvents={[]}
        addFiles={vi.fn()}
        apiService={{} as never}
        chatAttachments={[]}
        clearAllAttachments={vi.fn()}
        dragHandlers={{
          onDragEnter: vi.fn(),
          onDragLeave: vi.fn(),
          onDragOver: vi.fn(),
          onDrop: vi.fn(),
        }}
        dragState={{ isActive: false }}
        error={extras.error ?? null}
        followUps={extras.followUps}
        getCompletedAttachments={() => []}
        isAttachmentUploading={false}
        isBusy={extras.isBusy ?? false}
        isReadOnly={isReadOnly}
        isRunActive={extras.isRunActive ?? false}
        isSubmittingInputRequest={false}
        latestProposedPlan={extras.latestProposedPlan ?? null}
        layoutMode="fixed"
        onClearError={vi.fn()}
        onMoveFollowUp={extras.onMoveFollowUp}
        onRemoveFollowUp={extras.onRemoveFollowUp}
        onSend={extras.onSend ?? vi.fn()}
        onSendFollowUpNow={extras.onSendFollowUpNow}
        onStop={vi.fn()}
        onSubmitInputRequest={vi.fn()}
        pendingInputRequest={extras.pendingInputRequest ?? null}
        promptBarSuggestions={extras.promptBarSuggestions ?? null}
        removeAttachment={vi.fn()}
        showSuggestedActionsWhenNotEmpty={Boolean(extras.promptBarSuggestions)}
        socketConnectionState={extras.socketConnectionState ?? 'connected'}
      />
    </AgentGenerationReviewDockContext.Provider>
  );
}

function renderPromptBar(
  isReadOnly: boolean,
  extras: PromptBarExtras = {},
): RenderResult {
  return render(buildPromptBar(isReadOnly, extras));
}

describe('AgentChatPromptBar', () => {
  beforeEach(() => {
    hasRenderableComposerTasksMock.mockReturnValue(false);
    composerShellMock.mockReturnValue(null);
  });

  it.each([
    { error: 'This approval expired. Prepare the action again.' },
    { socketConnectionState: 'reconnecting' as const },
  ])('does not shade the transcript above a composer notice: %s', (extras) => {
    renderPromptBar(false, extras);

    expect(document.querySelector('[data-composer-top-fade]')).toBeNull();
    expect(
      document.querySelector('[data-composer-prompt-slot]'),
    ).toContainElement(screen.getByTestId('chat-input'));
  });

  it('keeps read-only threads from rendering a second generation surface', () => {
    renderPromptBar(true);

    expect(screen.getByTestId('chat-input')).toHaveAttribute(
      'data-disabled',
      'true',
    );
    expect(screen.getByTestId('chat-input')).toHaveAttribute(
      'data-top-attached',
      'false',
    );
  });

  it('renders queued follow-ups above the composer', () => {
    renderPromptBar(false, {
      followUps: [
        {
          content: 'Write a caption next',
          createdAt: '2026-08-13T00:00:00.000Z',
          id: 'q-1',
          status: 'queued',
          threadId: 'thread-1',
        },
      ],
      isBusy: true,
      isRunActive: true,
      onMoveFollowUp: vi.fn(),
      onRemoveFollowUp: vi.fn(),
      onSendFollowUpNow: vi.fn(),
    });

    const queue = screen.getByTestId('composer-follow-up-queue');
    expect(queue).toHaveTextContent('Write a caption next');
    expect(queue).toHaveAccessibleName('count');
    expect(screen.getByLabelText('remove')).toBeInTheDocument();
  });

  it('keeps the composer writable and Stop visible while a run is active', () => {
    renderPromptBar(false, {
      isBusy: true,
      isRunActive: true,
    });

    const input = screen.getByTestId('chat-input');
    expect(input).toHaveAttribute('data-disabled', 'false');
    expect(input).toHaveAttribute('data-show-stop', 'true');
    expect(input).toHaveAttribute('data-will-queue', 'true');
  });

  it('renders follow-up chips above the composer once the turn has settled', () => {
    renderPromptBar(false, {
      promptBarSuggestions: <div data-testid="follow-up-chips" />,
    });

    expect(screen.getByTestId('follow-up-chips')).toBeInTheDocument();
  });

  it('hides follow-up chips while the task panel sits above the composer', () => {
    hasRenderableComposerTasksMock.mockReturnValue(true);

    renderPromptBar(false, {
      isRunActive: true,
      promptBarSuggestions: <div data-testid="follow-up-chips" />,
    });

    expect(screen.queryByTestId('follow-up-chips')).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-input')).toHaveAttribute(
      'data-top-attached',
      'true',
    );
  });

  it('hides follow-up chips while an input request is pending', () => {
    renderPromptBar(false, {
      pendingInputRequest: {
        inputRequestId: 'input-1',
        prompt: 'Pick a format',
        threadId: 'thread-1',
        title: 'Format',
      },
      promptBarSuggestions: <div data-testid="follow-up-chips" />,
    });

    expect(screen.queryByTestId('follow-up-chips')).not.toBeInTheDocument();
  });
});

describe('AgentChatPromptBar dock composer', () => {
  const followUps = [
    {
      content: 'Write a caption next',
      createdAt: '2026-08-13T00:00:00.000Z',
      id: 'q-1',
      status: 'queued' as const,
      threadId: 'thread-1',
    },
  ];
  const queueHandlers = {
    onMoveFollowUp: vi.fn(),
    onRemoveFollowUp: vi.fn(),
    onSendFollowUpNow: vi.fn(),
  };
  // A plan saved before statuses existed still waits on a review.
  const planWithoutStatus: AgentProposedPlan = {
    content: '1. Draft the tweets',
    createdAt: '2026-08-13T00:00:00.000Z',
    explanation: 'Draft first.',
    id: 'plan-1',
    updatedAt: '2026-08-13T00:00:00.000Z',
  };

  beforeEach(() => {
    hasRenderableComposerTasksMock.mockReturnValue(false);
    composerShellMock.mockReturnValue({ placement: 'dock' });
  });

  function scrollerOf(testId: string): Element | null {
    return screen.getByTestId(testId).closest('[data-composer-top-scroll]');
  }

  it('caps the rows above the prompt, the review slot included', () => {
    renderPromptBar(false, {
      followUps,
      ...queueHandlers,
      reviewDockElement: document.createElement('div'),
    });

    expect(scrollerOf('composer-follow-up-queue')).not.toBeNull();
    expect(scrollerOf('generation-review-dock-slot')).not.toBeNull();
  });

  it('leaves a docked plan out of the cap, even one with no status', () => {
    renderPromptBar(false, {
      followUps,
      ...queueHandlers,
      latestProposedPlan: planWithoutStatus,
      promptBarSuggestions: <div data-testid="follow-up-chips" />,
      reviewDockElement: document.createElement('div'),
    });

    expect(scrollerOf('composer-follow-up-queue')).not.toBeNull();
    expect(scrollerOf('generation-review-dock-slot')).toBeNull();
    // The plan is the panel above the prompt; suggestion chips wait for it.
    expect(screen.queryByTestId('follow-up-chips')).not.toBeInTheDocument();
  });

  it('keeps the queue folded when a plan docks', () => {
    const reviewDockElement = document.createElement('div');
    const extras = { followUps, ...queueHandlers, reviewDockElement };
    const { rerender } = renderPromptBar(false, extras);

    fireEvent.click(screen.getByRole('button', { name: 'collapse' }));
    expect(screen.getByRole('button', { name: 'expand' })).toBeInTheDocument();

    rerender(
      buildPromptBar(false, {
        ...extras,
        latestProposedPlan: {
          ...planWithoutStatus,
          status: 'awaiting_approval',
        },
      }),
    );

    expect(screen.getByRole('button', { name: 'expand' })).toBeInTheDocument();
    expect(screen.queryByText('Write a caption next')).toBeNull();
  });
});
