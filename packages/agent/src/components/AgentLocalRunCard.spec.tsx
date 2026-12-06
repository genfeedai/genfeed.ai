import { AgentLocalRunCard } from '@genfeedai/agent/components/AgentLocalRunCard';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const revealWorkspacePath = vi.fn(async () => undefined);

const action: AgentUiActionOf<'local_run_card'> = {
  id: 'local-run:m1',
  outputPath: '/Users/me/Genfeed/Koro/reel/final.mp4',
  steps: [
    { id: 's1', label: 'Burn captions', status: 'completed', tool: 'ffmpeg' },
    {
      id: 's2',
      label: 'Export 1080 × 1920',
      status: 'running',
      tool: 'ffmpeg',
    },
  ],
  title: 'On this computer',
  type: 'local_run_card',
};

function installBridge(): void {
  Object.defineProperty(window, 'genfeedDesktop', {
    configurable: true,
    value: { agentRuntime: { revealWorkspacePath } },
  });
}

afterEach(() => {
  Reflect.deleteProperty(window, 'genfeedDesktop');
  revealWorkspacePath.mockClear();
});

describe('AgentLocalRunCard', () => {
  it('lists each step with its status and the file it made', () => {
    installBridge();
    render(<AgentLocalRunCard action={action} />);

    const steps = screen.getAllByTestId('local-run-step');
    expect(steps).toHaveLength(2);
    expect(steps[0]).toHaveTextContent('Burn captions');
    expect(steps[0]).toHaveTextContent('Done');
    expect(steps[1]).toHaveTextContent('Running');
    expect(screen.getByTestId('local-run-output')).toHaveTextContent(
      'final.mp4',
    );
  });

  it('shows the file in the folder through Desktop', async () => {
    installBridge();
    render(<AgentLocalRunCard action={action} />);

    fireEvent.click(screen.getByRole('button', { name: 'Show in folder' }));

    await waitFor(() =>
      expect(revealWorkspacePath).toHaveBeenCalledWith(
        '/Users/me/Genfeed/Koro/reel/final.mp4',
      ),
    );
  });

  it('says so when Desktop refuses to show the file', async () => {
    installBridge();
    revealWorkspacePath.mockRejectedValueOnce(new Error('refused'));
    render(<AgentLocalRunCard action={action} />);

    fireEvent.click(screen.getByRole('button', { name: 'Show in folder' }));

    expect(
      await screen.findByText('That file could not be shown.'),
    ).toBeInTheDocument();
  });

  it('renders nothing on the web', () => {
    render(<AgentLocalRunCard action={action} />);

    expect(screen.queryByTestId('local-run-card')).toBeNull();
  });
});
