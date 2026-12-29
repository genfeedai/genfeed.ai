import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettingsDefaultModelsCardProps } from '@/features/settings/props/settings-default-models-card.props';
import SettingsProfilePage from './settings-profile-page';
import '@testing-library/jest-dom/vitest';

// Resolve against the real catalog so these assertions stay on the copy a user
// reads without requiring a NextIntlClientProvider in this focused unit suite.
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  activeLocale: 'en',
  setLocale: vi.fn(),
  successNotification: vi.fn(),
  currentTheme: 'dark',
  errorNotification: vi.fn(),
  mutateUser: vi.fn(),
  patchSettings: vi.fn(),
  findWorkflowEmailPreference: vi.fn(),
  getUsersService: vi.fn(),
  patchWorkflowEmailPreference: vi.fn(),
  setTheme: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: vi.fn(() => ({
    isLoaded: true,
    isSignedIn: true,
    user: {
      firstName: 'Test',
      fullName: 'Test User',
      id: 'user-123',
      imageUrl: null,
      lastName: 'User',
      primaryEmailAddress: { emailAddress: 'test@example.com' },
      publicMetadata: {},
      reload: vi.fn(),
      updatedAt: null,
    },
  })),
}));

vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: vi.fn(() => ({
    currentUser: {
      id: 'db-user-123',
      settings: {
        isAdvancedMode: true,
        isVideoNotificationsEmail: true,
        theme: 'dark',
      },
    },
    mutateUser: mocks.mutateUser,
  })),
}));

// Covered by its own suite; it reads shell providers this page test does not mount.
vi.mock('./settings-chat-apps-card', () => ({ default: () => null }));
vi.mock('./settings-computers-card', () => ({ default: () => null }));
vi.mock('./settings-home-app-card', () => ({ default: () => null }));
vi.mock('./settings-mcp-approval-card', () => ({ default: () => null }));
vi.mock('./settings-phone-sign-in-card', () => ({ default: () => null }));
vi.mock('./settings-default-models-card', () => ({
  default: ({ onChange }: SettingsDefaultModelsCardProps) => (
    <button
      onClick={() => onChange({ defaultImageModel: 'my-model' })}
      type="button"
    >
      Pick my image model
    </button>
  ),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(() => mocks.getUsersService),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: vi.fn(() => ({
      error: mocks.errorNotification,
      success: mocks.successNotification,
    })),
  },
}));

vi.mock('@app-i18n/app-locale', () => ({
  useAppLocale: () => ({
    locale: mocks.activeLocale,
    setLocale: mocks.setLocale,
  }),
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({ setTheme: mocks.setTheme, theme: mocks.currentTheme }),
}));

describe('SettingsProfilePage', () => {
  beforeAll(() => {
    Element.prototype.hasPointerCapture = vi.fn();
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentTheme = 'dark';
    mocks.activeLocale = 'en';
    mocks.patchSettings.mockResolvedValue(undefined);
    mocks.getUsersService.mockResolvedValue({
      findWorkflowEmailNotificationPreference:
        mocks.findWorkflowEmailPreference,
      patchMeSettings: mocks.patchSettings,
      patchWorkflowEmailNotificationPreference:
        mocks.patchWorkflowEmailPreference,
    });
    mocks.findWorkflowEmailPreference.mockResolvedValue({ isEnabled: false });
    mocks.patchWorkflowEmailPreference.mockImplementation(
      async (isEnabled: boolean) => ({ isEnabled }),
    );
  });

  it('should render without crashing', () => {
    const { container } = render(<SettingsProfilePage />);
    expect(container.firstChild).toBeInTheDocument();
    expect(screen.getByText('Language')).toBeInTheDocument();
    expect(screen.queryByText('Email Notifications')).not.toBeInTheDocument();
  });

  it('offers no settings for the app rail, which the sidebar replaced', () => {
    render(<SettingsProfilePage />);
    expect(screen.getByText('Language')).toBeInTheDocument();
    expect(screen.queryByText('Rail')).not.toBeInTheDocument();
  });

  it('saves a personal default model and says so when it cannot', async () => {
    render(<SettingsProfilePage />);
    const pick = screen.getByRole('button', { name: 'Pick my image model' });

    await userEvent.click(pick);
    expect(mocks.patchSettings).toHaveBeenCalledWith({
      defaultImageModel: 'my-model',
    });
    expect(mocks.mutateUser.mock.lastCall?.[0].settings).toMatchObject({
      defaultImageModel: 'my-model',
    });

    mocks.patchSettings.mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(pick);
    await waitFor(() =>
      expect(mocks.errorNotification).toHaveBeenCalledWith(
        'Could not save the model',
      ),
    );
  });

  it('offers a language picker for the app interface', () => {
    render(<SettingsProfilePage />);

    expect(screen.getByText('Language')).toBeInTheDocument();
    expect(
      screen.getByRole('combobox', { name: 'Language' }),
    ).toBeInTheDocument();
  });

  it('offers System, Light, and Dark appearance preferences', async () => {
    const user = userEvent.setup();
    render(<SettingsProfilePage />);

    expect(screen.getByText('Appearance')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Appearance' }));

    expect(
      await screen.findByRole('option', { name: 'System' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Light' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Dark' })).toBeInTheDocument();
  });

  it('applies and persists an appearance choice immediately', async () => {
    const user = userEvent.setup();
    render(<SettingsProfilePage />);

    await user.click(screen.getByRole('combobox', { name: 'Appearance' }));
    await user.click(await screen.findByRole('option', { name: 'Light' }));

    expect(mocks.setTheme).toHaveBeenCalledWith('light');
    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith({ theme: 'light' });
    });
    expect(
      mocks.setTheme.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    ).toBeLessThan(
      mocks.patchSettings.mock.invocationCallOrder[0] ??
        Number.NEGATIVE_INFINITY,
    );
    expect(mocks.mutateUser).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({ theme: 'light' }),
      }),
    );
  });

  it('rolls back the appearance and reports a failed save', async () => {
    const user = userEvent.setup();
    mocks.patchSettings.mockRejectedValue(new Error('save failed'));
    render(<SettingsProfilePage />);

    await user.click(screen.getByRole('combobox', { name: 'Appearance' }));
    await user.click(await screen.findByRole('option', { name: 'Light' }));

    await waitFor(() => {
      expect(mocks.setTheme).toHaveBeenLastCalledWith('dark');
      expect(mocks.errorNotification).toHaveBeenCalledWith(
        'Failed to save your appearance preference.',
      );
    });
  });

  it('offers English, French, German and Spanish, each in its own name, and the QA language only outside production', async () => {
    const user = userEvent.setup();
    render(<SettingsProfilePage />);

    await user.click(screen.getByRole('combobox', { name: 'Language' }));

    expect(
      (await screen.findAllByRole('option')).map(
        (option) => option.textContent,
      ),
    ).toEqual([
      'English',
      'Français',
      'Deutsch',
      'Español',
      'Pseudo-English (QA)',
    ]);
  });

  it('switches the interface at once and saves the language', async () => {
    const user = userEvent.setup();
    render(<SettingsProfilePage />);

    await user.click(screen.getByRole('combobox', { name: 'Language' }));
    await user.click(await screen.findByRole('option', { name: 'Français' }));

    expect(mocks.setLocale).toHaveBeenCalledWith('fr');
    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith({ locale: 'fr' });
      expect(mocks.successNotification).toHaveBeenCalledWith('Language saved.');
    });
  });

  it('goes back to the previous language and reports a failed save', async () => {
    const user = userEvent.setup();
    mocks.patchSettings.mockRejectedValue(new Error('save failed'));
    render(<SettingsProfilePage />);

    await user.click(screen.getByRole('combobox', { name: 'Language' }));
    await user.click(await screen.findByRole('option', { name: 'Deutsch' }));

    await waitFor(() => {
      expect(mocks.setLocale).toHaveBeenLastCalledWith('en');
      expect(mocks.errorNotification).toHaveBeenCalledWith(
        'Could not save your language.',
      );
    });
  });
});
