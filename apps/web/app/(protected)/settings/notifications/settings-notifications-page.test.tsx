import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsNotificationsPage from './settings-notifications-page';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  organizationSettings: {} as Record<string, unknown>,
  errorNotification: vi.fn(),
  mutateUser: vi.fn(),
  patchSettings: vi.fn(),
  findProductPreference: vi.fn(),
  patchProductPreference: vi.fn(),
  findWorkflowEmailPreference: vi.fn(),
  findAgentEmailPreference: vi.fn(),
  patchAgentEmailPreference: vi.fn(),
  getUsersService: vi.fn(),
  patchWorkflowEmailPreference: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: vi.fn(() => ({
    isLoaded: true,
    isSignedIn: true,
    user: { id: 'user-123' },
  })),
}));

vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: vi.fn(() => ({
    currentUser: {
      id: 'db-user-123',
      settings: {
        isVideoNotificationsEmail: true,
      },
    },
    mutateUser: mocks.mutateUser,
  })),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(() => mocks.getUsersService),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({ settings: mocks.organizationSettings }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: vi.fn(() => ({
      error: mocks.errorNotification,
      success: vi.fn(),
    })),
  },
}));

describe('SettingsNotificationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.organizationSettings = { isNotificationsEmailEnabled: true };
    mocks.patchSettings.mockResolvedValue(undefined);
    mocks.findProductPreference.mockImplementation(async (topic: string) => ({
      topic,
      isEnabled: topic === 'generation.status',
    }));
    mocks.patchProductPreference.mockImplementation(
      async (topic: string, isEnabled: boolean) => ({ topic, isEnabled }),
    );
    mocks.getUsersService.mockResolvedValue({
      findWorkflowEmailNotificationPreference:
        mocks.findWorkflowEmailPreference,
      findAgentEmailNotificationPreference: mocks.findAgentEmailPreference,
      patchAgentEmailNotificationPreference: mocks.patchAgentEmailPreference,
      patchMeSettings: mocks.patchSettings,
      findProductEmailPreference: mocks.findProductPreference,
      patchProductEmailPreference: mocks.patchProductPreference,
      patchWorkflowEmailNotificationPreference:
        mocks.patchWorkflowEmailPreference,
    });
    mocks.findAgentEmailPreference.mockResolvedValue({ isEnabled: false });
    mocks.patchAgentEmailPreference.mockImplementation(
      async (isEnabled: boolean) => ({ isEnabled }),
    );
    mocks.findWorkflowEmailPreference.mockResolvedValue({ isEnabled: false });
    mocks.patchWorkflowEmailPreference.mockImplementation(
      async (isEnabled: boolean) => ({ isEnabled }),
    );
  });

  it('says when the organization has email turned off', async () => {
    const notice = /Email is turned off for this organization\./;
    const { rerender } = render(<SettingsNotificationsPage />, {
      wrapper: queryClientWrapper(),
    });
    await screen.findByRole('switch', { name: 'Agent Emails' });
    expect(screen.queryByText(notice)).not.toBeInTheDocument();

    mocks.organizationSettings = { isNotificationsEmailEnabled: false };
    rerender(<SettingsNotificationsPage />);
    expect(screen.getByText(notice)).toBeInTheDocument();
  });

  it('renders email notification preferences from the catalog', async () => {
    render(<SettingsNotificationsPage />, { wrapper: queryClientWrapper() });

    expect(
      await screen.findByRole('switch', { name: 'Agent Emails' }),
    ).toBeEnabled();
    expect(
      screen.getByText('Send an email when an agent run fails.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Email Notifications')).toBeInTheDocument();
    expect(screen.getByText('Workflow Emails')).toBeInTheDocument();
    expect(screen.getByText('Generation updates')).toBeInTheDocument();
    expect(screen.getByText('Reviews and mentions')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Email when a generation taking at least two minutes completes or fails. You can leave the studio while it runs.',
      ),
    ).toBeInTheDocument();
  });

  it('shows skeleton toggles, never "off", until the saved values load', () => {
    mocks.findWorkflowEmailPreference.mockReturnValue(new Promise(() => {}));
    mocks.findAgentEmailPreference.mockReturnValue(new Promise(() => {}));
    mocks.findProductPreference.mockReturnValue(new Promise(() => {}));

    render(<SettingsNotificationsPage />, { wrapper: queryClientWrapper() });

    expect(
      screen.getByRole('status', { name: 'Workflow Emails' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: 'Generation updates' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.getByText('Workflow Emails')).toBeInTheDocument();
  });

  it('shows the saved values at once when coming back while they revalidate', async () => {
    mocks.findWorkflowEmailPreference.mockResolvedValue({ isEnabled: true });
    const client = createTestQueryClient();
    const firstVisit = render(<SettingsNotificationsPage />, {
      wrapper: queryClientWrapper(client),
    });
    const toggle = await screen.findByRole('switch', {
      name: 'Workflow Emails',
    });
    await waitFor(() => expect(toggle).toBeChecked());
    await screen.findByRole('switch', { name: 'Generation updates' });
    firstVisit.unmount();

    mocks.findWorkflowEmailPreference.mockReturnValue(new Promise(() => {}));
    mocks.findAgentEmailPreference.mockReturnValue(new Promise(() => {}));
    mocks.findProductPreference.mockReturnValue(new Promise(() => {}));
    render(<SettingsNotificationsPage />, {
      wrapper: queryClientWrapper(client),
    });

    expect(
      screen.getByRole('switch', { name: 'Workflow Emails' }),
    ).toBeChecked();
    expect(
      screen.getByRole('switch', { name: 'Generation updates' }),
    ).toBeChecked();
  });

  it('persists generation email preference through the durable topic API', async () => {
    const user = userEvent.setup();
    render(<SettingsNotificationsPage />, { wrapper: queryClientWrapper() });

    const toggle = await screen.findByRole('switch', {
      name: 'Generation updates',
    });
    await waitFor(() => expect(toggle).toBeChecked());
    await user.click(toggle);

    await waitFor(() => {
      expect(mocks.patchProductPreference).toHaveBeenCalledWith(
        'generation.status',
        false,
      );
    });
  });

  it('loads and persists the durable workflow email preference', async () => {
    const user = userEvent.setup();
    mocks.findWorkflowEmailPreference.mockResolvedValue({ isEnabled: true });
    render(<SettingsNotificationsPage />, { wrapper: queryClientWrapper() });

    const toggle = await screen.findByRole('switch', {
      name: 'Workflow Emails',
    });
    await waitFor(() => expect(toggle).toBeChecked());
    await user.click(toggle);

    await waitFor(() => {
      expect(mocks.patchWorkflowEmailPreference).toHaveBeenCalledWith(false);
    });
    expect(mocks.patchSettings).not.toHaveBeenCalledWith(
      expect.objectContaining({
        isWorkflowNotificationsEmail: expect.anything(),
      }),
    );
  });

  it('aborts the workflow preference load when the page unmounts', async () => {
    mocks.findWorkflowEmailPreference.mockReturnValue(new Promise(() => {}));
    const { unmount } = render(<SettingsNotificationsPage />, {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(mocks.findWorkflowEmailPreference).toHaveBeenCalledWith(
        expect.any(AbortSignal),
      );
    });
    const signal = mocks.findWorkflowEmailPreference.mock.calls[0]?.[0];
    expect(signal?.aborted).toBe(false);

    unmount();

    expect(signal?.aborted).toBe(true);
  });

  it('keeps an unknown workflow preference disabled and supports retry', async () => {
    const user = userEvent.setup();
    mocks.findWorkflowEmailPreference.mockRejectedValueOnce(
      new Error('load failed'),
    );
    render(<SettingsNotificationsPage />, { wrapper: queryClientWrapper() });

    const toggle = await screen.findByRole('switch', {
      name: 'Workflow Emails',
    });
    expect(
      await screen.findByText('Workflow email preference could not be loaded.'),
    ).toBeInTheDocument();
    expect(toggle).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(toggle).toBeEnabled());
    expect(mocks.findWorkflowEmailPreference).toHaveBeenCalledTimes(2);
  });
  it('persists agent emails independently from workflow emails', async () => {
    const user = userEvent.setup();
    render(<SettingsNotificationsPage />, { wrapper: queryClientWrapper() });
    const toggle = await screen.findByRole('switch', { name: 'Agent Emails' });
    await waitFor(() => expect(toggle).toBeEnabled());
    await user.click(toggle);
    await waitFor(() =>
      expect(mocks.patchAgentEmailPreference).toHaveBeenCalledWith(true),
    );
    expect(mocks.patchWorkflowEmailPreference).not.toHaveBeenCalled();
  });

  it('rolls back agent preference when saving fails', async () => {
    mocks.patchAgentEmailPreference.mockRejectedValue(new Error('save failed'));
    const user = userEvent.setup();
    render(<SettingsNotificationsPage />, { wrapper: queryClientWrapper() });
    const toggle = await screen.findByRole('switch', { name: 'Agent Emails' });
    await waitFor(() => expect(toggle).toBeEnabled());
    await user.click(toggle);
    await waitFor(() => expect(mocks.errorNotification).toHaveBeenCalled());
    expect(toggle).not.toBeChecked();
  });

  it('aborts the agent preference request on unmount', async () => {
    mocks.findAgentEmailPreference.mockReturnValue(new Promise(() => {}));
    const { unmount } = render(<SettingsNotificationsPage />, {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() =>
      expect(mocks.findAgentEmailPreference).toHaveBeenCalled(),
    );
    const signal = mocks.findAgentEmailPreference.mock.calls[0]?.[0];
    unmount();
    expect(signal.aborted).toBe(true);
  });
  it('lets an agent find every preference by name and change two in one call', async () => {
    const agent = createAgent();
    const agentEmailSave = Promise.withResolvers<{ isEnabled: boolean }>();
    mocks.patchAgentEmailPreference.mockReturnValue(agentEmailSave.promise);
    render(<SettingsNotificationsPage />, { wrapper: queryClientWrapper() });
    await screen.findByRole('switch', { name: 'Agent Emails' });
    await screen.findByRole('switch', { name: 'Generation updates' });

    expect(
      agent.snapshot().map((entry) => `${entry.component}: ${entry.label}`),
    ).toEqual([
      'switch: Workflow Emails',
      'switch: Agent Emails',
      'switch: Getting started',
      'switch: Weekly recap',
      'switch: Daily recap',
      'switch: Brand performance digest',
      'switch: Publishing reminders',
      'switch: Credit balance alerts',
      'switch: Generation updates',
      'switch: Reviews and mentions',
    ]);

    // The first save is still in flight when the second step runs.
    const result = await agent.act({
      steps: [
        { action: 'setChecked', args: [true], ref: 'Agent Emails' },
        { action: 'setChecked', args: [false], ref: 'Generation updates' },
      ],
    });
    agentEmailSave.resolve({ isEnabled: true });

    expect(result.error).toBeUndefined();
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Generation updates' }),
      ).not.toBeChecked(),
    );
    expect(screen.getByRole('switch', { name: 'Agent Emails' })).toBeChecked();
    expect(mocks.patchAgentEmailPreference).toHaveBeenCalledWith(true);
    expect(mocks.patchProductPreference).toHaveBeenCalledWith(
      'generation.status',
      false,
    );
  });
});
