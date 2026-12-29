import '@testing-library/jest-dom/vitest';
import { PlatformRole } from '@genfeedai/contracts';
import type { IUser } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserDetails from './user-details';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@services/core/clipboard.service', () => ({
  ClipboardService: { getInstance: () => ({ copyToClipboard: vi.fn() }) },
}));

const actions = vi.hoisted(() => ({
  complete: vi.fn(),
  profile: vi.fn(),
  reset: vi.fn(),
  signupNetwork: vi.fn(),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    updateAdminProfile: actions.profile,
    completeOnboarding: actions.complete,
    resetOnboarding: actions.reset,
    findSignupNetwork: actions.signupNetwork,
  }),
}));

const user = {
  createdAt: '2026-10-17T21:21:00.000Z',
  email: 'jane@example.com',
  handle: 'jane',
  id: 'user-1',
  isOnboardingCompleted: true,
  lastActiveAt: null,
  platformRole: PlatformRole.USER,
  signupAttribution: {
    landingPath: '/muse/x-twitter',
    referrerDomain: 'google.com',
  },
} as unknown as IUser;

function renderDetails(
  element: React.ReactElement<ComponentProps<typeof UserDetails>>,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{element}</QueryClientProvider>,
  );
}

describe('UserDetails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.signupNetwork.mockResolvedValue({
      id: user.id,
      ipAddress: null,
      location: null,
    });
  });
  it('shows the user ID in its own letter case', () => {
    renderDetails(<UserDetails user={user} />);

    expect(screen.getByRole('button', { name: /user-1/ })).not.toHaveClass(
      'capitalize',
    );
  });

  it('shows an open deletion request, also next to a ban', () => {
    renderDetails(
      <UserDetails
        user={{
          ...user,
          banned: true,
          deletionRequestedAt: '2026-12-29T09:00:00.000Z',
        }}
      />,
    );
    expect(screen.getByText('Banned')).toBeInTheDocument();
    expect(screen.getAllByText('Deletion requested')).toHaveLength(2);
  });

  it('cancels edits without writing and discards the draft on reopen', () => {
    renderDetails(<UserDetails user={user} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(screen.getByLabelText('First name'), {
      target: { value: 'Draft' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(actions.profile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    expect(screen.getByLabelText('First name')).toHaveValue('');
  });

  it('preserves a legacy full name when opening the profile editor', () => {
    renderDetails(
      <UserDetails
        user={{
          ...user,
          firstName: '',
          lastName: '',
          name: 'Jane Example',
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    expect(screen.getByLabelText('First name')).toHaveValue('Jane Example');
  });

  it('saves the profile and publishes the returned record to the parent', async () => {
    const updated = {
      ...user,
      firstName: 'Jane',
      lastName: 'Example',
      handle: 'jane-new',
    };
    actions.profile.mockResolvedValue(updated);
    const onUpdated = vi.fn();
    renderDetails(<UserDetails user={user} onUpdated={onUpdated} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(screen.getByLabelText('First name'), {
      target: { value: 'Jane' },
    });
    fireEvent.change(screen.getByLabelText('Last name'), {
      target: { value: 'Example' },
    });
    fireEvent.change(screen.getByLabelText('Handle'), {
      target: { value: 'jane-new' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated));
    expect(actions.profile).toHaveBeenCalledWith(user.id, {
      firstName: 'Jane',
      lastName: 'Example',
      handle: 'jane-new',
    });
    expect(screen.getByText('Jane Example')).toBeInTheDocument();
  });

  it('retains the draft when saving fails so the operator can retry', async () => {
    actions.profile.mockRejectedValue(new Error('Network unavailable'));
    renderDetails(<UserDetails user={user} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(screen.getByLabelText('First name'), {
      target: { value: 'Draft' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('First name')).toHaveValue('Draft');
  });

  it('requires confirmation before resetting onboarding', async () => {
    actions.reset.mockResolvedValue({
      ...user,
      isOnboardingCompleted: false,
      onboardingStartedAt: null,
      onboardingCompletedAt: null,
      onboardingType: null,
      onboardingStepsCompleted: [],
    });
    renderDetails(<UserDetails user={user} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset onboarding' }));
    expect(actions.reset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(actions.reset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reset onboarding' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reset' }));
    await waitFor(() =>
      expect(actions.reset).toHaveBeenCalledExactlyOnceWith(user.id),
    );
    expect(await screen.findByText('In progress')).toBeInTheDocument();
    expect(actions.profile).not.toHaveBeenCalled();
    expect(actions.complete).not.toHaveBeenCalled();
  });

  it('marks onboarding completed for a user still in onboarding', async () => {
    const pending = {
      ...user,
      isOnboardingCompleted: false,
    } as unknown as IUser;
    actions.complete.mockResolvedValue({
      ...pending,
      isOnboardingCompleted: true,
    });
    renderDetails(<UserDetails user={pending} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark as completed' }));
    await waitFor(() =>
      expect(actions.complete).toHaveBeenCalledExactlyOnceWith(user.id),
    );
    expect(
      await screen.findByText('Onboarding marked as completed.'),
    ).toBeInTheDocument();
    const badge = screen
      .getByText('Status')
      .nextElementSibling?.querySelector('[data-slot="badge"]');
    expect(badge).toHaveTextContent('Completed');
    expect(
      screen.queryByRole('button', { name: 'Mark as completed' }),
    ).not.toBeInTheDocument();
    expect(actions.reset).not.toHaveBeenCalled();
  });

  it('offers no completion action once onboarding is completed', () => {
    renderDetails(<UserDetails user={user} />);
    expect(
      screen.queryByRole('button', { name: 'Mark as completed' }),
    ).not.toBeInTheDocument();
  });

  it.each([
    [true, 'Completed'],
    [false, 'In progress'],
  ])(
    'shows onboarding status as a badge when completed is %s',
    (isOnboardingCompleted, label) => {
      renderDetails(<UserDetails user={{ ...user, isOnboardingCompleted }} />);

      const badge = screen
        .getByText('Status')
        .nextElementSibling?.querySelector('[data-slot="badge"]');
      expect(badge).toHaveTextContent(label);
    },
  );

  it('shows the signup source fields the record carries', () => {
    renderDetails(<UserDetails user={user} />);

    expect(screen.getByText('google.com')).toBeInTheDocument();
    expect(screen.getByText('/muse/x-twitter')).toBeInTheDocument();
    expect(screen.getByText('jane')).toBeInTheDocument();
  });

  it('shows the recorded signup IP and approximate location', async () => {
    actions.signupNetwork.mockResolvedValue({
      id: user.id,
      ipAddress: '2001:db8::1',
      location: { city: 'Valletta', country: 'Malta', region: 'Valletta' },
    });
    renderDetails(<UserDetails user={user} />);
    expect(await screen.findByText('2001:db8::1')).toBeInTheDocument();
    expect(screen.getByText('Valletta, Malta')).toBeInTheDocument();
  });

  it('reads a dash for fields the record lacks', () => {
    renderDetails(<UserDetails user={{ ...user, signupAttribution: null }} />);

    expect(screen.queryByText('Unknown')).not.toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(3);
  });

  it('labels the platform role', () => {
    renderDetails(
      <UserDetails user={{ ...user, platformRole: PlatformRole.SUPERADMIN }} />,
    );

    expect(screen.getByText('Superadmin')).toBeInTheDocument();
  });
});
