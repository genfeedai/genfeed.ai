import { AgentRemoteCompanionButton } from '@genfeedai/agent/components/AgentRemoteCompanionButton';
import type {
  IDesktopRemoteSessionRecord,
  IDesktopStudioStatus,
} from '@genfeedai/contracts/desktop';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

const sampleSessions: IDesktopRemoteSessionRecord[] = [
  {
    createdAt: '2026-12-08T10:00:00.000Z',
    expiresAt: '2026-12-09T10:00:00.000Z',
    label: 'Phone companion',
    revokedAt: null,
    scopes: ['studio:read', 'studio:decide'],
    sessionId: 'sess-phone-1',
  },
];

const sampleStatus: IDesktopStudioStatus = {
  activeTurns: 1,
  baseUrl: 'http://127.0.0.1:41901',
  mcpGatewayUrl: 'http://127.0.0.1:41901/mcp/up/genfeed',
  pendingDecisions: 2,
  port: 41901,
  studioMcpUrl: 'http://127.0.0.1:41901/mcp/studio',
};

describe('AgentRemoteCompanionButton', () => {
  it('generates a scoped one-time pairing code and revokes active paired sessions', async () => {
    const user = userEvent.setup();
    const onCreatePairing = vi.fn().mockResolvedValue({
      code: 'GENF-4821',
      expiresAt: '2026-12-08T10:15:00.000Z',
      pairingId: 'pair-1',
      scopes: ['studio:read'],
    });
    const onRevokeSession = vi.fn().mockResolvedValue(true);

    render(
      <AgentRemoteCompanionButton
        onCreatePairing={onCreatePairing}
        onRevokeSession={onRevokeSession}
        sessions={sampleSessions}
        status={sampleStatus}
      />,
    );

    fireEvent.click(screen.getByTestId('agent-remote-companion-button'));

    expect(screen.getByTestId('remote-companion-endpoint')).toHaveTextContent(
      'http://127.0.0.1:41901/companion',
    );
    expect(screen.getByText('Phone companion')).toBeInTheDocument();

    // Narrow scope to read-only before generating a pairing code.
    await user.click(screen.getByTestId('remote-companion-scope-select'));
    await user.click(screen.getByRole('option', { name: 'Read only (read)' }));

    fireEvent.click(screen.getByTestId('remote-companion-generate-button'));

    await waitFor(() =>
      expect(onCreatePairing).toHaveBeenCalledWith(['studio:read']),
    );
    expect(
      screen.getByTestId('remote-companion-pairing-code'),
    ).toHaveTextContent('GENF-4821');

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() =>
      expect(onRevokeSession).toHaveBeenCalledWith('sess-phone-1'),
    );
  });
});
