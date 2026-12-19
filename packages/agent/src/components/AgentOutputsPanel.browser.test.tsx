import { AgentFullPage } from '@genfeedai/agent/components/AgentFullPage';
import { AgentFullPageMobileDrawers } from '@genfeedai/agent/components/AgentFullPageMobileDrawers';
import { AgentPanel } from '@genfeedai/agent/components/AgentPanel';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import messages from '../../../../apps/web/messages/en/agent.json';
import uiMessages from '../../../../apps/web/messages/en/ui.json';
import '../../tests/fixtures/outputs-panel.browser.css';

// The hosts and the outputs panel are real; everything around them is stubbed.
// The media stub is as tall as a vertical video, taller than any host here.
vi.mock('@genfeedai/agent/components/AgentMediaArtifactPreview', () => ({
  AgentMediaArtifactPreview: () => (
    <div data-testid="tall-preview" style={{ height: 900 }} />
  ),
}));
vi.mock('@genfeedai/agent/components/AgentTextArtifactPreview', () => ({
  AgentTextArtifactPreview: () => null,
}));
vi.mock('@contexts/ui/context-sidebar-context', () => ({
  ContextSidebarPanel: ({ children }: { children: ReactNode }) => (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: 500,
        width: 340,
      }}
    >
      {children}
    </div>
  ),
  useContextSidebar: () => null,
}));
vi.mock('@genfeedai/agent/components/useAgentFullPage', () => ({
  useAgentFullPage: () => ({ hasThreadOutputs: true, resolvedActions: [] }),
}));
vi.mock('@genfeedai/agent/components/AgentChatContainer', () => ({
  AgentChatContainer: () => null,
}));
vi.mock('@genfeedai/agent/components/AgentSidebarContent', () => ({
  AgentSidebarContent: () => null,
}));
vi.mock('@genfeedai/agent/components/AgentSetupPanel', () => ({
  AgentSetupPanel: () => null,
}));
vi.mock('@genfeedai/agent/components/AgentFullPageMobileBar', () => ({
  AgentFullPageMobileBar: () => null,
}));
vi.mock('@genfeedai/agent/components/AgentCreativeDecisionInbox', () => ({
  AgentCreativeDecisionInbox: () => null,
}));
vi.mock('@genfeedai/agent/components/AgentStudioDelegationsPanel', () => ({
  AgentStudioDelegationsPanel: () => null,
}));
vi.mock('@genfeedai/agent/components/AgentContextCoveragePanel', () => ({
  AgentContextCoveragePanel: () => null,
}));
vi.mock('@genfeedai/agent/components/AgentCliTerminal', () => ({
  AgentCliTerminalBody: () => null,
  AgentCliTerminalControls: () => null,
  useAgentCliTerminal: () => ({}),
}));
vi.mock('@genfeedai/agent/components/AgentOAuthConnectMenu', () => ({
  AgentOAuthConnectMenu: () => null,
}));
vi.mock('@genfeedai/agent/components/AgentTerminalHeader', () => ({
  AgentTerminalHeader: () => null,
}));
vi.mock('@genfeedai/agent/hooks/use-agent-runtime-selection', () => ({
  useAgentRuntimeSelection: () => ({}),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@genfeedai/helpers', async () => {
  const { cn } = await import('@genfeedai/helpers/formatting/cn/cn.util');
  return { cn };
});

const apiService = {
  getCreditsInfo: async () => null,
} as unknown as AgentApiService;

const noop = () => undefined;

/** Ancestors that cut off whatever does not fit inside them. */
function getClippingAncestors(element: Element): Element[] {
  const ancestors: Element[] = [];
  for (
    let parent = element.parentElement;
    parent && parent !== document.body;
    parent = parent.parentElement
  ) {
    if (getComputedStyle(parent).overflowY !== 'visible') {
      ancestors.push(parent);
    }
  }
  return ancestors;
}

/** Pixels of the element a person sees after scrolling everything they can. */
function getReachableHeight(element: Element): number {
  const ancestors = getClippingAncestors(element);
  for (const ancestor of ancestors) {
    // `overflow: hidden` scrolls from code but not for a person.
    if (getComputedStyle(ancestor).overflowY !== 'hidden') {
      ancestor.scrollTop = ancestor.scrollHeight;
    }
  }
  const rect = element.getBoundingClientRect();
  const visible = ancestors.reduce(
    (bounds, ancestor) => {
      const clip = ancestor.getBoundingClientRect();
      return {
        bottom: Math.min(bounds.bottom, clip.bottom),
        top: Math.max(bounds.top, clip.top),
      };
    },
    { bottom: rect.bottom, top: rect.top },
  );
  return Math.max(0, visible.bottom - visible.top);
}

const hosts: { name: string; ui: ReactElement }[] = [
  {
    name: 'context sidebar',
    ui: (
      <AgentFullPage
        apiService={apiService}
        showThreadSidebar={false}
        threadId="thread-1"
      />
    ),
  },
  {
    name: 'mobile drawer',
    ui: (
      <AgentFullPageMobileDrawers
        agentSetup={{} as never}
        apiService={apiService}
        hasThreadOutputs
        mobileOutputsOpen
        mobileSetupOpen={false}
        mobileThreadsOpen={false}
        onMobileOutputsOpenChange={noop}
        onMobileSetupOpenChange={noop}
        onMobileThreadsOpenChange={noop}
        showSetupPanel={false}
        showThreadSidebar={false}
      />
    ),
  },
  {
    name: 'dock',
    ui: (
      <div style={{ height: 500, width: 420 }}>
        <AgentPanel apiService={apiService} />
      </div>
    ),
  },
];

describe('AgentOutputsPanel output list', () => {
  beforeEach(() => {
    document.documentElement.dataset.theme = 'dark';
    window.localStorage.setItem('genfeed:agent-panel:tab', 'outputs');
    useAgentChatStore.setState(
      {
        ...useAgentChatStore.getInitialState(),
        activeThreadId: 'thread-1',
        isOpen: true,
        messages: [
          {
            content: 'assistant',
            createdAt: '2026-03-20T10:00:00.000Z',
            id: 'message-1',
            metadata: {
              uiActions: [
                {
                  id: 'action-1',
                  videos: ['https://cdn.test/output-1.mp4'],
                  title: 'Launch variants',
                  type: 'content_preview_card',
                },
              ],
            },
            role: 'assistant',
            threadId: 'thread-1',
          },
        ],
      },
      true,
    );
  });

  it.each(hosts)(
    'stays fully reachable below a tall preview in the $name',
    async ({ name, ui }) => {
      await page.viewport(1280, 720);
      await render(
        <NextIntlClientProvider
          locale="en"
          messages={{ agent: messages, ui: uiMessages }}
        >
          {ui}
        </NextIntlClientProvider>,
      );
      await expect
        .element(page.getByTestId('tall-preview'))
        .toBeInTheDocument();
      const card = page
        .getByRole('button', { name: /Launch variants/ })
        .element();

      const reachableHeight = getReachableHeight(card);
      await page.screenshot({
        path: `../../dist/vitest/screenshots/13706-${name.replace(' ', '-')}.png`,
      });

      expect(card.getBoundingClientRect().height).toBeGreaterThan(60);
      expect(reachableHeight).toBeCloseTo(
        card.getBoundingClientRect().height,
        0,
      );
    },
  );
});
