import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import NewsletterSettingsPage from '@/features/newsletter/settings/NewsletterSettingsPage';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  settings: undefined as Record<string, unknown> | undefined,
  success: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: 'brand-1' }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.error, success: mocks.success }),
  },
}));
vi.mock('@/features/newsletter/hooks/use-newsletter-module', () => ({
  NEWSLETTER_QUERY_KEY: 'newsletter',
  useNewsletterService: () => async () => ({
    updateSettings: mocks.updateSettings,
  }),
  useNewsletterSettings: () => ({ data: mocks.settings }),
}));

function savedSettings(overrides: Record<string, unknown> = {}) {
  return {
    footerText: null,
    isAttributionEnabled: true,
    isWelcomeEnabled: false,
    paidPriceCredits: null,
    postalAddress: null,
    replyTo: null,
    senderName: 'Moonrise',
    welcomeBody: null,
    welcomeSubject: null,
    ...overrides,
  };
}

describe('NewsletterSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateSettings.mockResolvedValue(savedSettings());
  });

  afterEach(() => {
    mocks.settings = undefined;
  });

  it('loads the saved sender name', () => {
    mocks.settings = savedSettings();
    const { container } = render(<NewsletterSettingsPage />);

    expect(
      container.querySelector<HTMLInputElement>('#newsletter-sender-name'),
    ).toHaveValue('Moonrise');
  });

  it('keeps what is typed when the settings are read again', () => {
    mocks.settings = savedSettings();
    const { container, rerender } = render(<NewsletterSettingsPage />);
    const senderName = () =>
      container.querySelector<HTMLInputElement>('#newsletter-sender-name');

    fireEvent.change(senderName() as HTMLInputElement, {
      target: { value: 'Moonrise Weekly, typing' },
    });

    // A save lands and the settings are fetched again with the older copy.
    mocks.settings = savedSettings();
    rerender(<NewsletterSettingsPage />);

    expect(senderName()).toHaveValue('Moonrise Weekly, typing');
  });

  it('allows turning off the Genfeed attribution footer without a paid plan', async () => {
    mocks.settings = savedSettings({
      isAttributionEnabled: true,
      postalAddress: '123 Main St, Austin, TX',
    });
    render(<NewsletterSettingsPage />);

    const toggle = screen.getByRole('switch', {
      name: /Show "Sent with Genfeed"/,
    });
    expect(toggle).toBeEnabled();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          isAttributionEnabled: false,
          postalAddress: '123 Main St, Austin, TX',
        }),
      ),
    );
  });

  it('shows a notice until a postal address is entered', () => {
    mocks.settings = savedSettings({ postalAddress: null });
    render(<NewsletterSettingsPage />);

    expect(
      screen.getByText(
        'Add a postal address before sending test emails or issues.',
      ),
    ).toBeVisible();

    fireEvent.change(screen.getByLabelText('Postal address'), {
      target: { value: '123 Main St, Austin, TX' },
    });

    expect(
      screen.queryByText(
        'Add a postal address before sending test emails or issues.',
      ),
    ).not.toBeInTheDocument();
  });
});
