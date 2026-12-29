// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CloudGenfeedActionNode } from './CloudGenfeedActionNode';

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
              properties: { brandId: { type: 'string' } },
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
    credentials: [],
    selectedBrand: { label: 'Shipshit' },
  }),
}));

vi.mock(
  '@/features/agents/hooks/agent-strategies/use-agent-strategies',
  () => ({
    useAgentStrategies: () => ({ strategies: [] }),
  }),
);

function renderNode(parameters: Record<string, unknown>) {
  const props = {
    data: { actionId: 'daily-publishing.resolve', parameters },
    id: 'node-1',
    type: 'genfeedAction',
  } as unknown as ComponentProps<typeof CloudGenfeedActionNode>;

  return render(
    <ReactFlowProvider>
      <CloudGenfeedActionNode {...props} />
    </ReactFlowProvider>,
  );
}

describe('CloudGenfeedActionNode', () => {
  it('asks for a brand the step has not saved, even with one selected in the app', () => {
    renderNode({});

    expect(screen.getByRole('combobox', { name: 'Brand' }).textContent).toBe(
      'Select a brand',
    );
  });

  it('shows the brand the step has saved', () => {
    renderNode({ brandId: 'brand-acme' });

    expect(screen.getByRole('combobox', { name: 'Brand' }).textContent).toBe(
      'Acme',
    );
  });
});
