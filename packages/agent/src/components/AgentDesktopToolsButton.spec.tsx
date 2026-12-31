import { AgentDesktopToolsButton } from '@genfeedai/agent/components/AgentDesktopToolsButton';
import type { IDesktopEditingTool } from '@genfeedai/contracts/desktop';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const detectEditingTools = vi.fn();

const tool = (
  overrides: Partial<IDesktopEditingTool> & Pick<IDesktopEditingTool, 'key'>,
): IDesktopEditingTool => ({
  installCommand: `brew install ${overrides.key}`,
  label: overrides.key,
  minimumVersion: null,
  path: '/opt/homebrew/bin/x',
  status: 'found',
  version: '1.0',
  ...overrides,
});

function installBridge(tools: IDesktopEditingTool[]): void {
  detectEditingTools.mockResolvedValue({ tools });
  Object.defineProperty(window, 'genfeedDesktop', {
    configurable: true,
    value: { app: { detectEditingTools } },
  });
}

afterEach(() => {
  Reflect.deleteProperty(window, 'genfeedDesktop');
  detectEditingTools.mockReset();
});

describe('AgentDesktopToolsButton', () => {
  it('renders nothing on the web', () => {
    render(<AgentDesktopToolsButton />);

    expect(screen.queryByTestId('agent-tools-button')).toBeNull();
  });

  it('is quiet when every tool is ready', async () => {
    installBridge([tool({ key: 'ffmpeg' })]);
    render(<AgentDesktopToolsButton />);

    expect(
      await screen.findByRole('button', { name: 'Tools on this computer' }),
    ).toBeInTheDocument();
  });

  it('warns about a missing tool and lists its install command', async () => {
    installBridge([
      tool({ key: 'ffmpeg' }),
      tool({
        installCommand: 'brew install python',
        key: 'python',
        label: 'Python 3',
        path: null,
        status: 'missing',
        version: null,
      }),
    ]);
    const user = userEvent.setup();
    render(<AgentDesktopToolsButton />);

    await user.click(
      await screen.findByRole('button', {
        name: 'Tools on this computer, 1 missing',
      }),
    );

    expect(
      await screen.findByText('One is missing.', { exact: false }),
    ).toBeInTheDocument();
    const row = screen.getByTestId('agent-tool-python');
    expect(row).toHaveTextContent('brew install python');
    expect(row).toHaveTextContent('Missing');
    expect(screen.getByTestId('agent-tool-ffmpeg')).toHaveTextContent('Ready');
  });

  it('says so when the tools cannot be checked', async () => {
    detectEditingTools.mockRejectedValue(new Error('no'));
    Object.defineProperty(window, 'genfeedDesktop', {
      configurable: true,
      value: { app: { detectEditingTools } },
    });
    const user = userEvent.setup();
    render(<AgentDesktopToolsButton />);

    await user.click(
      await screen.findByRole('button', { name: 'Tools on this computer' }),
    );

    expect(
      await screen.findByText('Tools could not be checked.'),
    ).toBeInTheDocument();
  });
});
