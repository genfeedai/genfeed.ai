// @vitest-environment jsdom

import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import type { WorkflowNode } from '@genfeedai/contracts/types';
import { useUIStore, useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudActionNodeInspector } from './CloudActionNodeInspector';

const DAILY_PUBLISHING_NODE_DATA = {
  actionId: 'daily-publishing.resolve',
  parameters: { brandId: 'brand-shipshit' },
};

vi.mock('@/features/workflows/hooks/useWorkflowModelCatalog', () => ({
  useWorkflowModelCatalog: () => ({
    hasError: false,
    isLoading: false,
    models: [],
  }),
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

function selectNodeWithData(data: Record<string, unknown>) {
  useWorkflowStore.setState({
    isDirty: false,
    nodes: [
      {
        data,
        id: 'node-1',
        position: { x: 0, y: 0 },
        type: 'genfeedAction',
      } as unknown as WorkflowNode,
    ],
  });
  useUIStore.getState().selectNode('node-1');
}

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
    selectNodeWithData(DAILY_PUBLISHING_NODE_DATA);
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

  it('leaves the workflow unchanged when a node is only selected', () => {
    const data = { actionId: 'daily-publishing.resolve', parameters: {} };
    selectNodeWithData(data);

    renderInspector();

    expect(useWorkflowStore.getState().isDirty).toBe(false);
    expect(useWorkflowStore.getState().nodes[0]?.data).toEqual(data);
  });

  it('asks for a brand and timezone the step has not saved', () => {
    selectNodeWithData({
      actionId: 'daily-publishing.resolve',
      parameters: {},
    });

    renderInspector();

    expect(screen.getByRole('combobox', { name: 'Brand' }).textContent).toBe(
      'Select a brand',
    );
    expect(screen.getByRole('combobox', { name: 'Timezone' }).textContent).toBe(
      'Select a timezone',
    );
  });

  it('warns that YouTube may hold a reply with a link and offers {{name}}', () => {
    selectNodeWithData({
      actionId: 'postReply',
      parameters: {
        isAutoSendEnabled: true,
        platform: 'youtube',
        text: 'Thanks {{name}}! Grab it here: https://genfeed.ai/guide',
      },
    });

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
