import { AgentChatPromptBar } from '@genfeedai/agent/components/AgentChatPromptBar';
import type { AgentComposerNotice } from '@genfeedai/agent/components/AgentComposerNotices';
import { AgentGenerationReviewDockContext } from '@genfeedai/agent/components/AgentGenerationReviewDockContext';
import { AgentPlanCard } from '@genfeedai/agent/components/AgentPlanCard';
import { AgentWebLocalCliNotice } from '@genfeedai/agent/components/AgentWebLocalCliNotice';
import type {
  AgentInputRequest,
  AgentProposedPlan,
} from '@genfeedai/agent/models/agent-chat.model';
import { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import type { ComposerFollowUp } from '@genfeedai/agent/utils/composer-follow-up-queue.util';
import { NextIntlClientProvider } from 'next-intl';
import { type ReactElement, useState } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import messages from '../../../../apps/web/messages/en/agent.json';
import commonMessages from '../../../../apps/web/messages/en/common.json';
import uiMessages from '../../../../apps/web/messages/en/ui.json';
import '../../tests/fixtures/composer-drawer.browser.css';

vi.mock('@genfeedai/helpers', async () => {
  const { cn } = await import('@genfeedai/helpers/formatting/cn/cn.util');
  return { cn };
});
vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({
    connectionState: 'connected',
    isReady: false,
    subscribe: () => () => {},
  }),
}));

const STEPS = [
  { status: 'pending', step: 'Draft the hook' },
  { status: 'pending', step: 'Write the caption' },
  { status: 'pending', step: 'Pick the cover image' },
];

function buildPlan(status: AgentProposedPlan['status']): AgentProposedPlan {
  return {
    content: '1. Draft the hook\n2. Write the caption\n3. Pick the cover image',
    createdAt: '2026-12-21T09:00:00.000Z',
    explanation: 'Three short steps for the launch post.',
    id: 'plan-1',
    status,
    steps: STEPS,
    updatedAt: '2026-12-21T09:00:00.000Z',
  };
}

const QUESTION: AgentInputRequest = {
  inputRequestId: 'input-1',
  options: [
    { id: 'reel', label: 'Reel' },
    { id: 'carousel', label: 'Carousel' },
  ],
  prompt: 'Which format should the launch post use?',
  threadId: 'thread-1',
  title: 'Pick a format',
};

const FOLLOW_UPS: ComposerFollowUp[] = [
  {
    content: 'Also make a thumbnail for YouTube',
    createdAt: '2026-12-21T09:01:00.000Z',
    id: 'follow-up-1',
    status: 'queued',
    threadId: 'thread-1',
  },
];

const LOCAL_CLI_NOTICE: AgentComposerNotice = {
  content: (
    <AgentWebLocalCliNotice
      onSwitchToHosted={() => {}}
      runtime={{ key: 'local/claude-cli', label: 'Claude Code' } as never}
      threadComputer={null}
      threadId={null}
    />
  ),
  id: 'runtime-blocked',
};

type DrawerScenario = {
  error?: string;
  followUps?: ComposerFollowUp[];
  isRunActive?: boolean;
  isOffline?: boolean;
  isTurnStalled?: boolean;
  name: string;
  notices?: AgentComposerNotice[];
  pendingInputRequest?: AgentInputRequest;
  plan?: AgentProposedPlan;
};

const SCENARIOS: DrawerScenario[] = [
  { isRunActive: true, name: 'tasks', plan: buildPlan('approved') },
  { name: 'plan', plan: buildPlan('awaiting_approval') },
  // What a reload or a second tab can show: the run is active while the plan
  // still reads as awaiting.
  {
    isRunActive: true,
    name: 'tasks-plan',
    plan: buildPlan('awaiting_approval'),
  },
  { name: 'question', pendingInputRequest: QUESTION },
  {
    isRunActive: true,
    name: 'tasks-question',
    pendingInputRequest: QUESTION,
    plan: buildPlan('approved'),
  },
  { error: 'The run failed. Try again.', name: 'error' },
  {
    isRunActive: true,
    isTurnStalled: true,
    name: 'stalled-tasks',
    plan: buildPlan('approved'),
  },
  {
    followUps: FOLLOW_UPS,
    isRunActive: true,
    name: 'queue-tasks',
    plan: buildPlan('approved'),
  },
  {
    error: 'The run failed. Try again.',
    followUps: FOLLOW_UPS,
    name: 'queue-error-plan',
    plan: buildPlan('awaiting_approval'),
  },
  // What sending from a thread bound to a local CLI leaves on screen.
  {
    error: messages.localCliRuntime.webBlocked.replace(
      '{runtime}',
      'Claude Code',
    ),
    name: 'local-cli-error',
    notices: [LOCAL_CLI_NOTICE],
  },
  {
    error: 'The run failed. Try again.',
    isOffline: true,
    isRunActive: true,
    isTurnStalled: true,
    name: 'error-stalled-offline',
  },
];

const VIEWPORTS = [
  { height: 900, name: 'desktop', width: 1280 },
  { height: 844, name: 'phone', width: 390 },
] as const;

function PromptBarWithDock({
  apiService,
  scenario,
}: {
  apiService: AgentApiService;
  scenario: DrawerScenario;
}): ReactElement {
  const [dockElement, setDockElement] = useState<HTMLElement | null>(null);
  const plan = scenario.plan ?? null;
  const isPlanAwaiting = plan?.status === 'awaiting_approval';

  return (
    <AgentGenerationReviewDockContext.Provider
      value={{ activeActionId: null, dockElement }}
    >
      <AgentChatPromptBar
        activeWorkEvent={null}
        addFiles={() => {}}
        apiService={apiService}
        chatAttachments={[]}
        clearAllAttachments={() => {}}
        dragHandlers={{
          onDragEnter: () => {},
          onDragLeave: () => {},
          onDragOver: () => {},
          onDrop: () => {},
        }}
        dragState={{ isActive: false }}
        error={scenario.error ?? null}
        followUps={scenario.followUps}
        getCompletedAttachments={() => []}
        isAttachmentUploading={false}
        isBusy={Boolean(scenario.isRunActive)}
        isReadOnly={false}
        isRunActive={Boolean(scenario.isRunActive)}
        isSubmittingInputRequest={false}
        isTurnStalled={scenario.isTurnStalled}
        latestProposedPlan={plan}
        layoutMode="fixed"
        notices={scenario.notices}
        onClearError={() => {}}
        onKeepWaiting={() => {}}
        onMoveFollowUp={() => {}}
        onRemoveFollowUp={() => {}}
        onReviewDockElement={setDockElement}
        onSend={() => true}
        onSendFollowUpNow={() => {}}
        onStop={() => {}}
        onStopAndRetry={() => {}}
        onSubmitInputRequest={() => {}}
        pendingInputRequest={scenario.pendingInputRequest ?? null}
        promptBarSuggestions={null}
        removeAttachment={() => {}}
        showSuggestedActionsWhenNotEmpty={false}
        socketConnectionState={scenario.isOffline ? 'offline' : 'connected'}
        workEvents={[]}
      />
      {/* The timeline portals the plan that waits on a decision the same way. */}
      {plan && isPlanAwaiting && dockElement
        ? createPortal(
            <AgentPlanCard
              decision={{
                isBusy: false,
                onApprove: () => {},
                onRequestChanges: () => true,
              }}
              placement="dock"
              plan={plan}
            />,
            dockElement,
          )
        : null}
    </AgentGenerationReviewDockContext.Provider>
  );
}

/** The pieces that can dock on the prompt bar, whichever are showing. */
const SECTION_SELECTORS = [
  '[data-testid="composer-follow-up-queue"]',
  '[data-testid="agent-composer-tasks"]',
  '[data-composer-drawer] [role="alert"]',
  '[data-testid="agent-input-request-drawer"]',
  '[data-testid="agent-plan-card"]',
];

function getSections(): HTMLElement[] {
  return SECTION_SELECTORS.flatMap((selector) =>
    Array.from(document.querySelectorAll<HTMLElement>(selector)),
  ).filter((section) => section.getBoundingClientRect().height > 0);
}

describe('the drawer docked on the prompt bar', () => {
  beforeEach(() => {
    document.documentElement.dataset.theme = 'dark';
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.setState({ activeThreadId: 'thread-1' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ data: [] }))),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  for (const viewport of VIEWPORTS) {
    it.each(SCENARIOS)(
      `reads as one surface at ${viewport.name} width: $name`,
      async (scenario) => {
        await page.viewport(viewport.width, viewport.height);
        const apiService = new AgentApiService({
          baseUrl: 'http://api.test',
          getToken: async () => 'test-token',
        });
        await render(
          <NextIntlClientProvider
            locale="en"
            messages={{
              agent: messages,
              common: commonMessages,
              ui: uiMessages,
            }}
          >
            <PromptBarWithDock apiService={apiService} scenario={scenario} />
          </NextIntlClientProvider>,
        );
        await expect
          .element(page.getByTestId('agent-chat-input-shell'))
          .toBeVisible();
        await page.screenshot({
          path: `../../dist/vitest/screenshots/composer-drawer-${viewport.name}-${scenario.name}.png`,
        });

        const shell = page.getByTestId('agent-chat-input-shell').element();
        const shellBox = shell.getBoundingClientRect();
        const drawer = document.querySelector<HTMLElement>(
          '[data-composer-drawer]',
        );
        expect(drawer).not.toBeNull();
        if (!drawer) return;
        const drawerBox = drawer.getBoundingClientRect();
        const drawerStyle = getComputedStyle(drawer);

        // The prompt keeps its own rounded top; the drawer is inset by the
        // same amount on both sides and tucks its bottom edge under it.
        expect(getComputedStyle(shell).borderTopLeftRadius).not.toBe('0px');
        expect(drawerBox.left - shellBox.left).toBeCloseTo(8, 0);
        expect(shellBox.right - drawerBox.right).toBeCloseTo(8, 0);
        expect(drawerBox.bottom).toBeGreaterThan(shellBox.top);
        expect(drawerBox.bottom - shellBox.top).toBeLessThanOrEqual(13);
        expect(drawerStyle.borderTopLeftRadius).not.toBe('0px');

        // However many are due, one notice shows.
        const visibleNotices = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[role="alert"], [role="status"][data-size]',
          ),
        ).filter((element) => element.getBoundingClientRect().height > 0);
        expect(visibleNotices.length).toBeLessThanOrEqual(1);

        // Every docked piece is a section of that one frame: no frame of its
        // own, full drawer width, stacked without overlap and never under the
        // prompt.
        const sections = getSections();
        expect(sections.length).toBeGreaterThan(0);
        const boxes = sections
          .map((section) => ({
            box: section.getBoundingClientRect(),
            section,
          }))
          .sort((a, b) => a.box.top - b.box.top);
        let previousBottom = drawerBox.top;
        for (const { box, section } of boxes) {
          const style = getComputedStyle(section);
          expect(drawer.contains(section)).toBe(true);
          expect(style.borderLeftWidth).toBe('0px');
          expect(style.borderTopLeftRadius).toBe('0px');
          expect(box.left).toBeGreaterThanOrEqual(drawerBox.left);
          expect(box.right).toBeLessThanOrEqual(drawerBox.right);
          expect(box.top).toBeGreaterThanOrEqual(previousBottom - 0.5);
          expect(box.bottom).toBeLessThanOrEqual(shellBox.top + 0.5);
          previousBottom = box.bottom;
        }
      },
    );
  }

  it('shows no drawer when nothing waits on the prompt bar', async () => {
    await page.viewport(1280, 900);
    const apiService = new AgentApiService({
      baseUrl: 'http://api.test',
      getToken: async () => 'test-token',
    });
    await render(
      <NextIntlClientProvider
        locale="en"
        messages={{ agent: messages, common: commonMessages, ui: uiMessages }}
      >
        <PromptBarWithDock
          apiService={apiService}
          scenario={{ name: 'idle' }}
        />
      </NextIntlClientProvider>,
    );
    await expect
      .element(page.getByTestId('agent-chat-input-shell'))
      .toBeVisible();
    const drawer = document.querySelector<HTMLElement>(
      '[data-composer-drawer]',
    );
    expect(drawer?.getBoundingClientRect().height ?? 0).toBe(0);
  });
});
