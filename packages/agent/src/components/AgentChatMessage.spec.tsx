import '@agent-tests/media-preview-mocks';
import { AgentChatMessage } from '@genfeedai/agent/components/AgentChatMessage';
import type { AgentChatMessage as AgentChatMessageType } from '@genfeedai/agent/models/agent-chat.model';
import type { KnowledgeReceipt } from '@genfeedai/contracts/interfaces';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SCROLL_FOCUS_SURFACE_CLASS } from '@ui/styles/scroll-focus';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const routerPush = vi.fn();

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/test-org/~/agent',
  useRouter: () => ({ push: routerPush }),
  useSearchParams: () => new URLSearchParams('view=full'),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/test-org/~${path}`,
    orgHref: (path: string) => `/test-org/~${path}`,
  }),
}));

vi.mock('./AiTextActionCard', () => ({
  AiTextActionCard: () => null,
}));
vi.mock('./AdsAgentCards', () => ({
  AdDetailSummaryCard: () => null,
  AdsSearchResultsCard: () => null,
  CampaignLaunchPrepCard: () => null,
}));
vi.mock('./AnalyticsSnapshotCard', () => ({
  AnalyticsSnapshotCard: () => null,
}));
vi.mock('./TurboRunCard', () => ({
  TurboRunCard: () => null,
}));
vi.mock('./TurboRunResultCard', () => ({
  TurboRunResultCard: () => (
    <div data-testid="turbo-run-result-card">TurboRun generation result</div>
  ),
}));
vi.mock('./BrandCreateCard', () => ({
  BrandCreateCard: () => null,
}));
vi.mock('./CampaignCard', () => ({
  CampaignControlCard: () => null,
  CampaignCreateCard: () => null,
}));
vi.mock('./ClipperWorkflowRunCard', () => ({
  ClipperWorkflowRunCard: () => null,
}));
vi.mock('./ContentCalendarCard', () => ({
  ContentCalendarCard: () => null,
}));
vi.mock('./CreditsBalanceCard', () => ({
  CreditsBalanceCard: () => null,
}));
vi.mock('./EngagementOpportunityCard', () => ({
  EngagementOpportunityCard: () => null,
}));
vi.mock('./GenerationActionCard', () => ({
  GenerationActionCard: () => null,
}));
vi.mock('./ImageTransformCard', () => ({
  ImageTransformCard: () => null,
}));
vi.mock('./IngredientAlternativesCard', () => ({
  IngredientAlternativesCard: () => null,
}));
vi.mock('./IngredientPickerCard', () => ({
  IngredientPickerCard: () => null,
}));
vi.mock('./OnboardingChecklistCard', () => ({
  OnboardingChecklistCard: () => null,
}));
vi.mock('./PublishPostCard', () => ({
  PublishPostCard: () => null,
}));
vi.mock('./ReviewGateCard', () => ({
  ReviewGateCard: () => null,
}));
vi.mock('./SchedulePostCard', () => ({
  SchedulePostCard: () => null,
}));
vi.mock('./StudioHandoffCard', () => ({
  StudioHandoffCard: () => null,
}));
vi.mock('./TrendingTopicsCard', () => ({
  TrendingTopicsCard: () => null,
}));
vi.mock('./VoiceCloneCard', () => ({
  VoiceCloneCard: () => null,
}));
vi.mock('./WorkflowExecuteCard', () => ({
  WorkflowExecuteCard: () => null,
}));
vi.mock('./WorkflowTriggerCard', () => ({
  WorkflowTriggerCard: () => null,
}));

vi.mock('../stores/agent-chat.store', () => ({
  useAgentChatStore: (
    selector: (state: { modelCosts: Record<string, number> }) => unknown,
  ) =>
    selector({
      modelCosts: {
        'deepseek/deepseek-v4-flash-0731': 1,
      },
    }),
}));

function buildMessage(
  role: AgentChatMessageType['role'],
  content: string,
): AgentChatMessageType {
  return {
    content,
    createdAt: '2026-03-06T14:00:00.000Z',
    id: `${role}-msg`,
    role,
    threadId: 'conv-1',
  };
}

const ONE_PIXEL_IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4//8/AwAI/AL+X2VINwAAAABJRU5ErkJggg==';

describe('AgentChatMessage', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the verified sources behind an assistant answer', () => {
    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', 'We ship every Thursday [1].'),
          metadata: {
            knowledgeCitations: {
              citations: [
                {
                  marker: 1,
                  receipt: {
                    excerpt: 'Releases go out on Thursdays.',
                    kind: 'TEXT',
                    purpose: 'BRAND_TRUTH',
                    relevance: 0.9,
                    sourceId: 'source-1',
                    title: 'Release calendar',
                    version: 3,
                    versionId: 'version-3',
                  } as KnowledgeReceipt,
                },
              ],
              unsupportedCount: 0,
            },
          },
        }}
      />,
    );

    const sources = screen.getByRole('region', { name: 'Sources' });
    expect(sources).toHaveTextContent('Release calendar');
    expect(sources).toHaveTextContent('Releases go out on Thursdays.');
  });

  it('does not show a sources list on answers without citations', () => {
    render(<AgentChatMessage message={buildMessage('assistant', 'Hello')} />);
    expect(screen.queryByTestId('knowledge-citations')).not.toBeInTheDocument();
  });

  it('does not truncate long assistant content', () => {
    const longAssistantContent = `${'A'.repeat(700)} tail-marker-assistant`;

    render(
      <AgentChatMessage
        message={buildMessage('assistant', longAssistantContent)}
      />,
    );

    expect(screen.queryByText('Show more')).toBeNull();
    expect(screen.getByText(/tail-marker-assistant/)).toBeTruthy();
  });

  it('keeps truncation behavior for long user content', () => {
    const longUserContent = `${'B'.repeat(700)} tail-marker-user`;

    render(
      <AgentChatMessage message={buildMessage('user', longUserContent)} />,
    );

    expect(screen.getByText('Show more')).toBeTruthy();
    expect(screen.getByText('Show more').previousElementSibling).toHaveClass(
      'max-h-24',
    );
  });

  it('does not collapse a user prompt at the 320-character cap', () => {
    render(
      <AgentChatMessage message={buildMessage('user', 'C'.repeat(320))} />,
    );

    expect(screen.queryByText('Show more')).toBeNull();
  });

  it('collapses a short user prompt that exceeds four lines', () => {
    const fiveLinePrompt = Array.from(
      { length: 5 },
      (_, index) => `line ${index + 1}`,
    ).join('\n');

    render(<AgentChatMessage message={buildMessage('user', fiveLinePrompt)} />);

    expect(screen.getByText('Show more')).toBeTruthy();
  });

  it('expands a collapsed user prompt with the Show more control', () => {
    render(
      <AgentChatMessage
        message={buildMessage('user', `${'D'.repeat(700)} tail-marker-expand`)}
      />,
    );

    act(() => {
      screen.getByText('Show more').click();
    });

    expect(screen.getByText('Show less')).toBeTruthy();
    expect(screen.getByText(/tail-marker-expand/)).toBeTruthy();
  });

  it('does not render model controls in assistant runtime UI', () => {
    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', 'Model metadata response'),
          metadata: {
            model: 'deepseek/deepseek-v4-flash-0731',
          },
        }}
      />,
    );

    expect(screen.queryByText('Use model')).toBeNull();
    expect(screen.queryByText('DeepSeek')).toBeNull();
    expect(screen.queryByText('1cr')).toBeNull();
  });

  it('renders a completed recent answer in full without replaying the stream', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-06T14:00:05.000Z'));
    const content = `${'Completed answer. '.repeat(100)}tail-marker`;
    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', content),
          createdAt: '2026-03-06T14:00:00.000Z',
        }}
      />,
    );
    expect(screen.getByText(/tail-marker/).textContent).toBe(content);
  });

  it('defers next-step controls until the current response settles', () => {
    const onUiAction = vi.fn();
    const message: AgentChatMessageType = {
      ...buildMessage('assistant', 'Choose what to do next.'),
      metadata: {
        uiActions: [
          {
            id: 'next-steps-stream',
            type: 'next_steps_card',
            title: 'Next steps',
            nextSteps: [
              {
                id: 'review',
                title: 'Review your posts',
                ctas: [
                  {
                    action: 'send_prompt',
                    label: 'Do it here',
                    payload: { prompt: 'Review my posts' },
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const view = render(
      <AgentChatMessage
        message={message}
        deferNextSteps
        onUiAction={onUiAction}
      />,
    );
    expect(screen.getByText('Choose what to do next.')).toBeVisible();
    expect(screen.queryByText('Review your posts')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();

    view.rerender(
      <AgentChatMessage message={message} onUiAction={onUiAction} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(onUiAction).toHaveBeenCalledWith('send_prompt', {
      prompt: 'Review my posts',
    });
  });

  it('renders assistant messages as inline content instead of bubbles', () => {
    const { container } = render(
      <AgentChatMessage
        message={buildMessage('assistant', 'Inline assistant')}
      />,
    );

    const surface = container.querySelector(
      '[data-message-role="assistant"][data-message-surface="inline"]',
    );

    expect(surface).toBeTruthy();
    expect(surface).toHaveClass('text-foreground');
    expect(surface?.className).not.toMatch(/text-foreground\//);
  });

  it('exposes heading semantics for assistant messages', () => {
    render(
      <AgentChatMessage
        message={buildMessage('assistant', 'Heading semantics')}
      />,
    );

    const heading = screen.getByRole('heading', {
      level: 3,
      name: 'Assistant message',
    });
    expect(heading).toBeTruthy();
    expect(heading.className).toMatch(/sr-only/);
  });

  it('exposes heading semantics for user messages', () => {
    render(<AgentChatMessage message={buildMessage('user', 'User prompt')} />);

    const heading = screen.getByRole('heading', {
      level: 3,
      name: 'Your message',
    });
    expect(heading).toBeTruthy();
    expect(heading.className).toMatch(/sr-only/);
    expect(screen.queryByText('You')).not.toBeInTheDocument();
  });

  it('names who wrote a user turn only when told to', () => {
    const { rerender } = render(
      <AgentChatMessage message={buildMessage('user', 'Make #4 shorter')} />,
    );
    expect(
      screen.queryByTestId('agent-message-author'),
    ).not.toBeInTheDocument();

    rerender(
      <AgentChatMessage
        author={{ name: 'Marco Rossi' }}
        message={buildMessage('user', 'Make #4 shorter')}
      />,
    );
    expect(screen.getByTestId('agent-message-author')).toHaveTextContent(
      'Marco Rossi',
    );
  });

  it('renders the user message as a compact bubble on the right that scrolls with the transcript', () => {
    const { container } = render(
      <AgentChatMessage message={buildMessage('user', 'User prompt')} />,
    );

    const surface = container.querySelector(
      '[data-message-role="user"][data-message-surface="prompt"]',
    );

    expect(surface).toHaveClass('w-fit');
    const bubble = screen.getByTestId('agent-user-prompt');
    expect(bubble).toHaveClass('bg-tertiary');
    expect(surface).toContainElement(bubble);
    expect(surface?.parentElement).toHaveClass('items-end');
    expect(container.querySelector('.sticky')).toBeNull();
  });

  it('shows the time right under its own message', () => {
    const message = buildMessage('user', 'Timed prompt');
    const { container } = render(<AgentChatMessage message={message} />);

    const time = container.querySelector('time');
    expect(time).toHaveAttribute('dateTime', message.createdAt);
    expect(container.firstElementChild).toContainElement(time);
  });

  it('shows the time under a text reply too', () => {
    const message = buildMessage('assistant', 'Here is the plan.');
    const { container } = render(<AgentChatMessage message={message} />);

    expect(container.querySelector('time')).toHaveAttribute(
      'dateTime',
      message.createdAt,
    );
  });

  it('keeps user prompt actions below the card and reveals them on hover or focus', () => {
    const { container } = render(
      <AgentChatMessage
        message={buildMessage('user', 'Copy this prompt')}
        onCopy={vi.fn()}
      />,
    );

    const copyButton = screen.getByRole('button', { name: 'Copy message' });
    const surface = container.querySelector(
      '[data-message-role="user"][data-message-surface="prompt"]',
    );
    expect(surface?.contains(copyButton)).toBe(false);
    const actions = copyButton.closest(
      '[class*="[@media(hover:hover)]:opacity-0"]',
    );
    expect(actions).toBeTruthy();
    expect(actions).toHaveClass('opacity-100');
    expect(actions).toHaveClass('[@media(hover:hover)]:opacity-0');
    expect(actions).toHaveClass(
      '[@media(hover:hover)]:group-hover:opacity-100',
    );
    expect(actions).toHaveClass(
      '[@media(hover:hover)]:group-focus-within:opacity-100',
    );
    expect(actions).not.toHaveClass('opacity-0');
  });

  it('offers retry only when the user prompt owns the terminal failure', () => {
    const onRetry = vi.fn();
    const message = buildMessage('user', 'Try this prompt');
    const { rerender } = render(
      <AgentChatMessage message={message} onRetry={onRetry} />,
    );

    expect(
      screen.queryByRole('button', { name: 'Retry message' }),
    ).not.toBeInTheDocument();

    rerender(
      <AgentChatMessage
        isRetryableUserPrompt
        message={message}
        onRetry={onRetry}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Retry message' }),
    ).toBeInTheDocument();
  });

  it('does not apply scroll-focus shadow to a highlighted user prompt', () => {
    const { container } = render(
      <AgentChatMessage
        isHighlighted
        message={buildMessage('user', 'Focused prompt')}
      />,
    );

    const surface = container.querySelector('[data-message-role="user"]');
    const card = screen.getByTestId('agent-user-prompt');
    expect(card.className).not.toContain(SCROLL_FOCUS_SURFACE_CLASS);
    expect(surface?.className).not.toContain(SCROLL_FOCUS_SURFACE_CLASS);
  });

  it('renders publish success CTA links from content preview cards', () => {
    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', 'Posts queued for publishing.'),
          metadata: {
            uiActions: [
              {
                ctas: [
                  { href: '/publishing', label: 'Open posts' },
                  {
                    href: '/analytics/posts?postId=post-1',
                    label: 'Open analytics',
                  },
                ],
                id: 'content-preview-1',
                title: 'Posts queued',
                type: 'content_preview_card',
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByRole('link', { name: 'Open posts' })).toHaveAttribute(
      'href',
      '/test-org/~/publishing',
    );
    expect(
      screen.getByRole('link', { name: 'Open analytics' }),
    ).toHaveAttribute('href', '/test-org/~/analytics/posts?postId=post-1');
  });

  it('renders batch generation result cards inline with assistant messages', () => {
    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', 'Your batch is in progress.'),
          metadata: {
            uiActions: [
              {
                turboRunCount: 20,
                completedCount: 0,
                creditsUsed: 5,
                id: 'batch-result-1',
                platforms: ['instagram', 'twitter'],
                status: 'processing',
                title: 'Batch generation started',
                type: 'turbo_run_result_card',
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByTestId('turbo-run-result-card')).toBeInTheDocument();
  });

  it('renders generated images from content preview cards', () => {
    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', 'Here is your image.'),
          metadata: {
            uiActions: [
              {
                id: 'content-preview-image',
                images: [ONE_PIXEL_IMAGE],
                title: 'Generated image',
                type: 'content_preview_card',
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByTestId('masonry-image')).toHaveAttribute(
      'data-url',
      ONE_PIXEL_IMAGE,
    );
    fireEvent.click(screen.getByTestId('masonry-image'));
    expect(screen.getByRole('dialog')).toHaveAttribute(
      'data-url',
      ONE_PIXEL_IMAGE,
    );
  });

  it('renders a generated post once when its product preview card owns the turn', () => {
    const tweet = 'Move fast, learn faster, and keep shipping.';
    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', 'Your post is ready.'),
          metadata: {
            contentType: 'post',
            generatedContent: tweet,
            uiActions: [
              {
                contentFormat: 'social_post',
                id: 'content-preview-post',
                platform: 'twitter',
                title: 'X post',
                tweets: [tweet],
                type: 'content_preview_card',
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getAllByText(tweet)).toHaveLength(1);
  });

  it('renders a resolved generation_action_card in the transcript (#4672)', () => {
    // GenerationActionCard is stubbed to null in this file (its own behavior
    // is covered by GenerationActionCard.spec.tsx) — this only proves the
    // action is no longer stripped before reaching UiActionRenderer, which
    // it was pre-#4672 so a completed Manual-mode review stayed visible.
    render(
      <AgentChatMessage
        apiService={{} as never}
        message={{
          ...buildMessage('assistant', 'Configure this image.'),
          metadata: {
            uiActions: [
              {
                generationType: 'image',
                id: 'generation-action-1',
                title: 'Generate image ingredient',
                type: 'generation_action_card',
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByText('Configure this image.')).toBeInTheDocument();
  });

  it('renders a completion summary card with quick actions and inline outputs', () => {
    const onRetry = vi.fn();

    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', ''),
          metadata: {
            isFallbackContent: true,
            uiActions: [
              {
                id: 'completion-card-1',
                outcomeBullets: [
                  '3 ad variations',
                  'CTA optimized for conversion',
                  'Ready for review',
                ],
                outputVariants: [
                  {
                    id: 'output-image-1',
                    kind: 'image',
                    title: 'Variant 1',
                    url: ONE_PIXEL_IMAGE,
                  },
                ],
                primaryCta: {
                  href: '/publishing/posts?publicationState=not-posted',
                  label: 'Review Draft',
                },
                secondaryCtas: [
                  {
                    action: 'send_prompt',
                    label: 'Edit',
                    payload: { prompt: 'Edit this result for a colder tone' },
                  },
                  {
                    action: 'send_prompt',
                    label: 'Create Variant',
                    payload: { prompt: 'Create three stronger variants' },
                  },
                ],
                status: 'completed',
                summaryText:
                  'Generated 3 LinkedIn caption variants for this topic.',
                title: 'Done',
                type: 'completion_summary_card',
              } as never,
            ],
          },
        }}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(
      screen.getByText('Generated 3 LinkedIn caption variants for this topic.'),
    ).toBeInTheDocument();
    expect(screen.getByText('3 ad variations')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review Draft' })).toHaveAttribute(
      'href',
      '/publishing/posts?publicationState=not-posted',
    );
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create Variant' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('masonry-image')).toHaveAttribute(
      'data-url',
      ONE_PIXEL_IMAGE,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Variant 1' }));
    expect(screen.getByRole('dialog')).toHaveAttribute(
      'data-url',
      ONE_PIXEL_IMAGE,
    );
    expect(
      screen.queryByText('Results are ready below.'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy result summary' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Retry result' }),
    ).toBeInTheDocument();
  });

  it('renders a simplified completion summary card without inline outputs', () => {
    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', ''),
          metadata: {
            isFallbackContent: true,
            uiActions: [
              {
                id: 'completion-card-2',
                outcomeBullets: ['Workflow scheduled for weekdays at 5pm'],
                primaryCta: {
                  href: '/automation/workflows/workflow-1',
                  label: 'Use in Workflow',
                },
                status: 'completed',
                summaryText:
                  'Created a recurring automation for your Instagram batch.',
                title: 'Done',
                type: 'completion_summary_card',
              } as never,
            ],
          },
        }}
      />,
    );

    expect(
      screen.getByText(
        /Created a recurring automation for your Instagram batch\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Use in Workflow' }),
    ).toHaveAttribute(
      'href',
      '/test-org/~/agent?view=full&workflow-canvas=workflow-1',
    );
    expect(screen.queryByTestId('masonry-image')).not.toBeInTheDocument();
  });

  it('makes structured actions inert while the conversation is busy', () => {
    render(
      <AgentChatMessage
        isBusy
        message={{
          ...buildMessage('assistant', ''),
          metadata: {
            uiActions: [
              {
                id: 'completion-card-busy',
                secondaryCtas: [
                  {
                    action: 'send_prompt',
                    label: 'Retry',
                    payload: { prompt: 'Retry this request' },
                  },
                ],
                status: 'completed',
                summaryText: 'Ready to retry.',
                title: 'Done',
                type: 'completion_summary_card',
              } as never,
            ],
          },
        }}
        onUiAction={vi.fn()}
      />,
    );

    expect(screen.getByTestId('ui-action-busy')).toHaveAttribute('inert');
  });

  it('collapses missing oauth platforms into one generic integrations card', () => {
    render(
      <AgentChatMessage
        message={{
          ...buildMessage('assistant', 'Connect your accounts.'),
          metadata: {
            uiActions: [
              {
                ctas: [
                  {
                    href: '/agent?connect-account=1',
                    label: 'Open integrations',
                  },
                ],
                id: 'oauth-connect-a',
                title: 'Choose an integration',
                type: 'oauth_connect_card',
              },
              {
                ctas: [
                  {
                    href: '/agent?connect-account=1',
                    label: 'Open integrations',
                  },
                ],
                id: 'oauth-connect-b',
                title: 'Choose an integration',
                type: 'oauth_connect_card',
              },
              {
                ctas: [
                  {
                    href: '/agent?connect-account=1',
                    label: 'Open integrations',
                  },
                ],
                id: 'oauth-connect-c',
                title: 'Choose an integration',
                type: 'oauth_connect_card',
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getAllByText('Choose an integration')).toHaveLength(1);
    // The card asks for one action, so it opens the Connect account dialog
    // over the conversation: same page, same query, one added parameter, and
    // never the Connectors modal.
    fireEvent.click(screen.getByRole('button', { name: 'Open integrations' }));
    expect(routerPush).toHaveBeenCalledTimes(1);
    expect(routerPush).toHaveBeenCalledWith(
      '/test-org/~/agent?view=full&connect-account=1',
      { scroll: false },
    );
    expect(screen.queryByText('Unknown')).toBeNull();
  });

  it('applies the shared scroll-focus shadow when highlighted', () => {
    const { container } = render(
      <AgentChatMessage
        isHighlighted={true}
        message={buildMessage('assistant', 'Focused message')}
      />,
    );

    const surface = container.querySelector('[data-message-role="assistant"]');
    expect(surface?.className).toContain(SCROLL_FOCUS_SURFACE_CLASS);
  });
  it('can show an interview answer without timeline metadata', () => {
    render(
      <AgentChatMessage
        showFooter={false}
        isReadOnly
        message={{
          ...buildMessage('user', 'A software product'),
          createdAt: '',
        }}
      />,
    );
    expect(screen.getByText('A software product')).toBeTruthy();
    expect(screen.queryByTestId('agent-message-footer')).toBeNull();
  });
});
