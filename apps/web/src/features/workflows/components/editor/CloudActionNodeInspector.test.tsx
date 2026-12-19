// @vitest-environment jsdom

import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudActionNodeInspector } from './CloudActionNodeInspector';

const DAILY_PUBLISHING_NODE_DATA = {
  actionId: 'daily-publishing.resolve',
  parameters: {},
};

const mocks = vi.hoisted(() => ({
  nodeData: {} as Record<string, unknown>,
  selectNode: vi.fn(),
  updateNodeData: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/actions')>();
  return {
    ...actual,
    getActionDefinition: (actionId: string) =>
      actionId === 'daily-publishing.resolve'
        ? {
            description: 'Brand settings and connected accounts.',
            id: actionId,
            inputSchema: {
              properties: {
                autoPublish: { type: 'boolean' },
                brandId: { type: 'string' },
                credentialIds: { items: { type: 'string' }, type: 'array' },
                timezone: { type: 'string' },
              },
              required: ['brandId'],
              type: 'object',
            },
            label: 'Accounts',
          }
        : actual.getActionDefinition(actionId),
  };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-shipshit',
    brands: [
      { id: 'brand-shipshit', label: 'Shipshit' },
      { id: 'brand-acme', label: 'Acme' },
    ],
    credentials: [
      {
        externalHandle: 'VincentShipsIt',
        id: 'cred-x',
        isConnected: true,
        platform: 'twitter',
      },
    ],
    selectedBrand: {
      agentConfig: { schedule: { timezone: 'UTC' } },
      label: 'Shipshit',
    },
  }),
}));

vi.mock(
  '@/features/agents/hooks/agent-strategies/use-agent-strategies',
  () => ({
    useAgentStrategies: () => ({ strategies: [] }),
  }),
);

vi.mock('@genfeedai/workflows/ui/stores', () => ({
  useUIStore: (selector: (state: object) => unknown) =>
    selector({ selectNode: mocks.selectNode, selectedNodeId: 'node-1' }),
  useWorkflowStore: (selector: (state: object) => unknown) =>
    selector({
      nodes: [
        {
          data: mocks.nodeData,
          id: 'node-1',
          type: 'genfeedAction',
        },
      ],
      updateNodeData: mocks.updateNodeData,
    }),
}));

function renderInspector() {
  return render(
    <ContextSidebarProvider>
      <ContextSidebarOutlet testId="context-sidebar" />
      <CloudActionNodeInspector />
    </ContextSidebarProvider>,
  );
}

describe('CloudActionNodeInspector', () => {
  beforeEach(() => {
    mocks.selectNode.mockClear();
    mocks.updateNodeData.mockClear();
    mocks.nodeData = DAILY_PUBLISHING_NODE_DATA;
  });

  it('shows the node settings in the context sidebar, not in its own column', () => {
    renderInspector();

    expect(
      within(screen.getByTestId('context-sidebar')).getByRole('combobox', {
        name: 'Brand',
      }),
    ).toBeTruthy();
  });

  it('shows a brand dropdown and account picker instead of id text fields', () => {
    renderInspector();

    expect(screen.getByRole('combobox', { name: 'Brand' })).toBeTruthy();
    expect(screen.getByText('Shipshit')).toBeTruthy();
    expect(
      screen.queryByPlaceholderText('Separate values with commas'),
    ).toBeNull();
    expect(screen.queryByLabelText(/Brand Id/i)).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Timezone' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Select connected accounts/i }),
    ).toBeTruthy();
  });

  it('warns that YouTube may hold a reply with a link and offers {{name}}', () => {
    mocks.nodeData = {
      actionId: 'postReply',
      parameters: {
        isAutoSendEnabled: true,
        platform: 'youtube',
        text: 'Thanks {{name}}! Grab it here: https://genfeed.ai/guide',
      },
    };

    renderInspector();

    expect(
      screen.getByText('Write {{name}} to greet the commenter by name.'),
    ).toBeTruthy();
    expect(
      screen.getByText(/YouTube can hold a reply with a link/),
    ).toBeTruthy();
    expect(screen.queryByText(/Instagram never makes links/)).toBeNull();
  });

  it('shows no reply notices on steps that do not reply', () => {
    renderInspector();

    expect(screen.queryByText(/to greet the commenter by name/)).toBeNull();
  });
});
