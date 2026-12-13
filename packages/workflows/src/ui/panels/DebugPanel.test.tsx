import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useExecutionStore } from '../stores/execution';
import { DebugPanel } from './DebugPanel';

const copyToClipboard = vi.fn(async () => true);

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: { getInstance: () => ({ copyToClipboard }) },
}));

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

describe('DebugPanel', () => {
  afterEach(() => {
    useExecutionStore.getState().clearDebugPayloads();
  });

  it('copies a payload through a translated copy button', async () => {
    useExecutionStore.getState().addDebugPayload({
      input: { prompt: 'a red door' },
      model: 'test-model',
      nodeId: 'node-1',
      nodeName: 'Generate image',
      nodeType: 'imageGen',
      timestamp: '2026-01-01T00:00:00.000Z',
    });
    render(<DebugPanel />);

    fireEvent.click(screen.getByRole('button', { name: /Generate image/ }));
    fireEvent.click(
      screen.getByRole('button', { name: 'pages.workflows.debugPanel.copy' }),
    );

    expect(
      await screen.findByRole('button', {
        name: 'pages.workflows.debugPanel.copied',
      }),
    ).toBeInTheDocument();
    expect(copyToClipboard).toHaveBeenCalledWith(
      JSON.stringify({ prompt: 'a red door' }, null, 2),
      expect.objectContaining({ isSilent: true }),
    );
  });
});
