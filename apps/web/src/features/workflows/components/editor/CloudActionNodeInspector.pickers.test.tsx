// @vitest-environment jsdom

import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { ModelCategory } from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreWorkflowNodeTypes } from '@/features/workflows/nodes/node-type-normalization';
import { CloudActionNodeInspector } from './CloudActionNodeInspector';

const mocks = vi.hoisted(() => ({
  retiredKeys: {} as Record<string, string>,
  actionId: 'imageGen',
  parameters: {} as Record<string, unknown>,
  updateNodeData: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    brands: [{ id: 'brand-1', label: 'Shipshit' }],
    credentials: [],
    organizationId: 'org-1',
    selectedBrand: { agentConfig: {}, label: 'Shipshit' },
  }),
}));

vi.mock(
  '@/features/agents/hooks/agent-strategies/use-agent-strategies',
  () => ({
    useAgentStrategies: () => ({ strategies: [] }),
  }),
);

vi.mock('@/features/workflows/hooks/useWorkflowModelCatalog', () => ({
  useWorkflowModelCatalog: (categories: readonly ModelCategory[]) => ({
    hasError: false,
    isLoading: false,
    models: (
      [
        {
          category: ModelCategory.IMAGE,
          key: 'black-forest-labs/flux-2-pro',
          label: 'Flux 2 Pro',
        },
        {
          category: ModelCategory.VIDEO,
          key: 'minimax/h3',
          label: 'MiniMax H3',
        },
        {
          category: ModelCategory.VIDEO,
          key: 'bytedance/seedance-2.5',
          label: 'Seedance 2.5',
        },
        {
          category: ModelCategory.VIDEO,
          key: 'test/registry',
          label: 'Registry video',
          resolutions: ['2k', '4k'],
          defaultResolution: '4k',
        },
        {
          category: ModelCategory.VIDEO,
          key: 'test/fixed',
          label: 'Fixed size',
        },
      ] as IModel[]
    ).filter((model) => categories.includes(model.category)),
  }),
}));

vi.mock('@/features/models/hooks/useRetiredModels', () => ({
  useRetiredModels: () => ({
    getRetiredModel: (key: string | null | undefined) =>
      key && mocks.retiredKeys[key]
        ? { key, label: mocks.retiredKeys[key] }
        : null,
    isLoading: false,
  }),
}));

vi.mock('@/features/workflows/hooks/useWorkflowRecentPrompts', () => ({
  useWorkflowRecentPrompts: (isEnabled: boolean) => ({
    hasError: false,
    isLoading: false,
    prompts: isEnabled ? [{ id: 'p-1', text: 'A neon alley at night' }] : [],
  }),
}));

vi.mock('@genfeedai/workflows/ui/stores', () => ({
  useSettingsStore: (selector: (state: object) => unknown) =>
    selector({ addRecentModel: vi.fn(), recentModels: [] }),
  useUIStore: (selector: (state: object) => unknown) =>
    selector({ selectNode: vi.fn(), selectedNodeId: 'node-1' }),
  useWorkflowStore: (selector: (state: object) => unknown) =>
    selector({
      nodes: [
        {
          data: { actionId: mocks.actionId, parameters: mocks.parameters },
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

describe('CloudActionNodeInspector pickers', () => {
  beforeEach(() => {
    mocks.actionId = 'imageGen';
    mocks.parameters = {};
    mocks.retiredKeys = {};
    mocks.updateNodeData.mockClear();
  });

  it.each([
    ['Seedance 2.5', 'bytedance/seedance-2.5', '2K', '720p'],
    ['Registry video', 'test/registry', '2K', '2k'],
    ['Registry video', 'test/registry', '768P', '4k'],
    ['Fixed size', 'test/fixed', '2K', undefined],
  ] as const)(
    'saves a compatible size for %s after H3 at %s',
    (label, model, from, to) => {
      mocks.actionId = 'videoGen';
      mocks.parameters = {
        model: 'minimax/h3',
        resolution: from,
        duration: 8,
        generate_audio: true,
      };
      renderInspector();
      fireEvent.click(screen.getByRole('button', { name: 'Model MiniMax H3' }));
      fireEvent.click(screen.getByRole('radio', { name: new RegExp(label) }));
      const patch = mocks.updateNodeData.mock.calls.at(-1)?.[1];
      const [saved] = restoreWorkflowNodeTypes([
        {
          id: 'node-1',
          type: 'genfeedAction',
          position: { x: 0, y: 0 },
          data: {
            ...mocks.parameters,
            actionId: 'videoGen',
            parameters: mocks.parameters,
            ...patch,
          },
        },
      ]);
      expect(saved.data?.config).toEqual({
        actionId: 'videoGen',
        parameters: {
          model,
          duration: 8,
          generate_audio: true,
          ...(to ? { resolution: to } : {}),
        },
      });
    },
  );

  it('offers only resolutions the selected video model accepts', async () => {
    const user = userEvent.setup();
    mocks.actionId = 'videoGen';
    mocks.parameters = { model: 'bytedance/seedance-2.5', resolution: '720p' };
    renderInspector();
    const picker = screen.getByRole('combobox', { name: 'Resolution' });
    expect(picker).toHaveTextContent('720p');
    await user.click(picker);
    const draft = await screen.findByRole('option', { name: /480p/ });
    expect(screen.queryByRole('option', { name: '2K' })).toBeNull();
    await user.click(draft);
    expect(mocks.updateNodeData.mock.calls.at(-1)?.[1]).toEqual({
      resolution: '480p',
      parameters: { model: 'bytedance/seedance-2.5', resolution: '480p' },
    });
  });

  it('replaces the model text field with a catalog picker for image generation', () => {
    mocks.parameters = { model: 'black-forest-labs/flux-2-pro' };
    renderInspector();

    expect(screen.queryByRole('textbox', { name: 'Model' })).toBeNull();
    const trigger = screen.getByRole('button', { name: 'Model Flux 2 Pro' });
    expect(trigger).toBeTruthy();

    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Choose a model' });
    expect(within(dialog).getByText('All models')).toBeTruthy();
  });

  it('shows the saved incompatible choice with the allowed sizes before a run', () => {
    mocks.actionId = 'videoGen';
    mocks.parameters = { model: 'bytedance/seedance-2.5', resolution: '2K' };
    renderInspector();
    expect(screen.getByRole('alert')).toHaveTextContent(/2K.*480p.*720p/);
    expect(mocks.parameters.resolution).toBe('2K');
  });

  it('writes the chosen catalog key into the node parameters', () => {
    renderInspector();

    fireEvent.click(
      screen.getByRole('button', { name: 'Model Choose a model' }),
    );
    fireEvent.click(screen.getByRole('radio', { name: /Flux 2 Pro/ }));

    expect(mocks.updateNodeData).toHaveBeenCalledWith('node-1', {
      model: 'black-forest-labs/flux-2-pro',
      parameters: { model: 'black-forest-labs/flux-2-pro' },
    });
  });

  it('flags a saved retired model and lets the user pick a new one', () => {
    mocks.retiredKeys = { 'genfeed-ai/old-flux': 'Old Flux' };
    mocks.parameters = { model: 'genfeed-ai/old-flux' };
    renderInspector();

    expect(screen.getByText('Old Flux was retired')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Pick new model' }));
    fireEvent.click(screen.getByRole('radio', { name: /Flux 2 Pro/ }));

    expect(mocks.updateNodeData).toHaveBeenCalledWith('node-1', {
      model: 'black-forest-labs/flux-2-pro',
      parameters: { model: 'black-forest-labs/flux-2-pro' },
    });
  });

  it('shows no retired flag for an active saved model', () => {
    mocks.parameters = { model: 'black-forest-labs/flux-2-pro' };
    renderInspector();

    expect(screen.queryByRole('button', { name: 'Pick new model' })).toBeNull();
  });

  it('writes a recent prompt into the prompt field', () => {
    renderInspector();

    fireEvent.click(
      screen.getByRole('button', { name: 'Use a recent prompt' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'A neon alley at night' }),
    );

    expect(mocks.updateNodeData).toHaveBeenCalledWith('node-1', {
      parameters: { prompt: 'A neon alley at night' },
      prompt: 'A neon alley at night',
    });
  });

  it('keeps the plain model field for actions without a catalog category', () => {
    mocks.actionId = 'upscale';
    renderInspector();

    expect(
      screen.queryByRole('button', { name: 'Model Choose a model' }),
    ).toBeNull();
    expect(screen.getByLabelText('Model')).toBeTruthy();
  });
});
