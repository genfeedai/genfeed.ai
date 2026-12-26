import { AgentRemotePermissionStack } from '@genfeedai/agent/components/AgentRemotePermissionStack';
import type { IAgentPermissionRequest } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/studio${path}` }),
}));

const returning = vi.hoisted(() => new URLSearchParams());
vi.mock('next/navigation', () => ({ useSearchParams: () => returning }));

const REQUEST: IAgentPermissionRequest = {
  command: 'bun test',
  decision: null,
  isAllowableRemotely: true,
  kind: 'execute',
  requestId: 'perm_1',
  title: 'Run the tests',
};

function renderStack(
  request: Partial<IAgentPermissionRequest> = {},
  answerPermissionRequest = vi.fn().mockResolvedValue({ isAccepted: true }),
  previous: IAgentPermissionRequest[] = [],
) {
  render(
    <AgentRemotePermissionStack
      apiService={{ answerPermissionRequest }}
      threadComputer={{
        computer: {
          createdAt: '2026-12-01T00:00:00.000Z',
          id: 'device-1',
          isOnline: true,
          isRemoteControlOn: true,
          lastSeenAt: '2026-12-23T00:00:00.000Z',
          name: 'Mac',
        },
        permissionRequests: [...previous, { ...REQUEST, ...request }],
      }}
      threadId="thread-1"
    />,
  );
  return answerPermissionRequest;
}

describe('AgentRemotePermissionStack', () => {
  it.each([
    ['Allow once', 'allow-once', 'Allowed once: Run the tests'],
    ['Decline', 'deny', 'Declined: Run the tests'],
  ])('sends "%s" for this one request', async (button, decision, receipt) => {
    const answer = renderStack();
    screen.getByText('bun test');
    expect(
      screen.queryByRole('button', { name: 'Always in workspace' }),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: button }));

    await screen.findByText(receipt);
    expect(answer).toHaveBeenCalledExactlyOnceWith(
      'thread-1',
      'perm_1',
      decision,
    );
  });

  it('offers the shared sign-in flow without answering, and still allows decline', async () => {
    const answer = renderStack({ requiresSignIn: true });
    const login = new URL(
      screen
        .getByRole('link', { name: 'Sign in again' })
        .getAttribute('href') ?? '',
      'https://app.example',
    );
    expect(login.pathname).toBe('/login');
    expect(login.searchParams.get('callbackUrl')).toBe(
      '/acme/studio/agent/thread-1?permissionRequest=perm_1',
    );
    expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull();
    expect(answer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await screen.findByText('Declined: Run the tests');
  });

  it('keeps the prompt pending when the sign-in ages between display and approval', async () => {
    renderStack(
      {},
      vi.fn().mockResolvedValue({ isAccepted: false, requiresSignIn: true }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    await screen.findByRole('link', { name: 'Sign in again' });
  });

  it('brings the still-pending question back without submitting the URL as a decision', () => {
    returning.set('permissionRequest', 'perm_1');
    returning.set('decision', 'allow-once');
    try {
      const answer = renderStack({ requiresSignIn: false }, undefined, [
        { ...REQUEST, requestId: 'another', title: 'Another question' },
      ]);
      const first = screen.getAllByRole('button', { name: 'Allow once' })[0];
      expect(
        first
          ?.closest('[data-testid^="acp-permission-card-"]')
          ?.getAttribute('data-testid'),
      ).toBe('acp-permission-card-perm_1');
      expect(answer).not.toHaveBeenCalled();
    } finally {
      returning.delete('permissionRequest');
      returning.delete('decision');
    }
  });

  it('only declines what cannot be shown whole', () => {
    renderStack({ isAllowableRemotely: false });

    screen.getByText(/can only be allowed on “Mac”/);
    expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull();
    screen.getByRole('button', { name: 'Decline' });
  });

  it('claims nothing for an answer that came too late or failed', async () => {
    const answer = vi
      .fn()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ isAccepted: false });
    renderStack({}, answer);
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    await screen.findByText(/did not reach “Mac”/);
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));

    await screen.findByText('No longer waiting: Run the tests');
  });

  it('shows an answer given in another tab', () => {
    renderStack({ decision: 'deny' });

    screen.getByText('Declined: Run the tests');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
