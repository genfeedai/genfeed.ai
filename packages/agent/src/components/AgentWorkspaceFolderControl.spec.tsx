import { AgentWorkspaceFolderControl } from '@genfeedai/agent/components/AgentWorkspaceFolderControl';
import { writeDesktopWorkspaceFolder } from '@genfeedai/agent/utils/desktop-workspace-folder.util';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const chooseWorkspaceFolder = vi.fn();

function installBridge(): void {
  Object.defineProperty(window, 'genfeedDesktop', {
    configurable: true,
    value: { agentRuntime: { chooseWorkspaceFolder } },
  });
}

afterEach(() => {
  Reflect.deleteProperty(window, 'genfeedDesktop');
  writeDesktopWorkspaceFolder(null);
  chooseWorkspaceFolder.mockReset();
});

describe('AgentWorkspaceFolderControl', () => {
  it('renders nothing on the web', () => {
    render(<AgentWorkspaceFolderControl />);

    expect(screen.queryByTestId('agent-workspace-folder')).toBeNull();
  });

  it('renders nothing in a Desktop build without local agents', () => {
    Object.defineProperty(window, 'genfeedDesktop', {
      configurable: true,
      value: {},
    });
    render(<AgentWorkspaceFolderControl />);

    expect(screen.queryByTestId('agent-workspace-folder')).toBeNull();
  });

  it('asks Desktop for a folder and shows its name', async () => {
    installBridge();
    chooseWorkspaceFolder.mockResolvedValue('/Users/me/Genfeed/Koro');
    const user = userEvent.setup();
    render(<AgentWorkspaceFolderControl />);

    await user.click(
      screen.getByRole('button', { name: 'Choose a project folder' }),
    );
    await user.click(await screen.findByText('Choose folder…'));

    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: 'Project folder /Users/me/Genfeed/Koro',
        }),
      ).toHaveTextContent('Koro'),
    );
    expect(window.localStorage.getItem('genfeed.desktop.workspaceFolder')).toBe(
      '/Users/me/Genfeed/Koro',
    );
  });

  it('shows why Desktop refused a folder and keeps the old choice', async () => {
    installBridge();
    writeDesktopWorkspaceFolder('/Users/me/Genfeed/Koro');
    chooseWorkspaceFolder.mockRejectedValue(
      new Error(
        "Error invoking remote method 'x': Error: Pick a project folder inside your home folder.",
      ),
    );
    const user = userEvent.setup();
    render(<AgentWorkspaceFolderControl />);

    await user.click(screen.getByRole('button', { name: /Project folder/u }));
    await user.click(await screen.findByText('Choose folder…'));

    expect(
      await screen.findByTestId('agent-workspace-folder-error'),
    ).toHaveTextContent('Pick a project folder inside your home folder.');
    expect(
      screen.getByRole('button', { name: /Project folder \/Users/u }),
    ).toBeInTheDocument();
  });

  it('stops using the folder on request', async () => {
    installBridge();
    writeDesktopWorkspaceFolder('/Users/me/Genfeed/Koro');
    const user = userEvent.setup();
    render(<AgentWorkspaceFolderControl />);

    await user.click(screen.getByRole('button', { name: /Project folder/u }));
    await user.click(await screen.findByText("Don't use a folder"));

    expect(
      await screen.findByRole('button', { name: 'Choose a project folder' }),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem('genfeed.desktop.workspaceFolder')).toBe(
      null,
    );
  });
});
