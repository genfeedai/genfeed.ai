import { DEFAULT_AGENT_CHAT_MODEL_KEY } from '@genfeedai/contracts/constants/agent-chat-models.constant';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSettingsStore } from '../stores/settingsStore';
import { useWorkflowStore } from '../stores/workflow';
import {
  catalogEntryForNodeType,
  useAddCatalogNode,
} from './useAddCatalogNode';

const { hostDefaults } = vi.hoisted(() => ({ hostDefaults: vi.fn() }));
vi.mock('../provider/WorkflowUIProvider', () => ({
  useWorkflowUIConfig: () => ({ actionParameterDefaults: hostDefaults }),
}));
vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useReactFlow: () => ({}),
}));

const initialDefaults = useSettingsStore.getState().defaults;
afterEach(() => {
  useWorkflowStore.setState({ nodes: [] });
  useSettingsStore.setState({ defaults: initialDefaults });
  hostDefaults.mockReset();
});

function addAction(actionId: string) {
  const { result } = renderHook(() => useAddCatalogNode());
  act(() => {
    result.current(catalogEntryForNodeType(actionId), { x: 0, y: 0 });
  });
  return useWorkflowStore.getState().nodes[0]?.data;
}

describe('new canvas actions', () => {
  it('prefills the video action with the full model key and keeps brand scope', () => {
    hostDefaults.mockReturnValue({ brandId: 'brand-a' });
    expect(addAction('videoGen')).toMatchObject({
      actionId: 'videoGen',
      parameters: {
        model: 'minimax/h3',
        aspectRatio: '16:9',
        duration: 8,
        resolution: '2K',
        generate_audio: true,
        brandId: 'brand-a',
      },
    });
  });
  it('keeps saved video choices without applying H3-specific options', () => {
    useSettingsStore.setState({
      defaults: { ...initialDefaults, videoModel: 'google/veo-3.1' },
    });
    expect(addAction('videoGen')).toMatchObject({
      parameters: { model: 'google/veo-3.1' },
    });
    expect(
      useWorkflowStore.getState().nodes[0]?.data.parameters,
    ).not.toHaveProperty('resolution');
  });
  it('keeps an explicit host choice', () => {
    hostDefaults.mockReturnValue({
      model: 'google/veo-3.1-fast',
      resolution: '1080p',
    });
    expect(addAction('videoGen')).toMatchObject({
      parameters: { model: 'google/veo-3.1-fast', resolution: '1080p' },
    });
  });
  it('prefills the language action with the catalog text default', () => {
    expect(addAction('llm')).toMatchObject({
      parameters: { model: DEFAULT_AGENT_CHAT_MODEL_KEY },
    });
  });
});
