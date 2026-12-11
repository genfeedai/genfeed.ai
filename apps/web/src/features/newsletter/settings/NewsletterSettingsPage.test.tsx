import { fireEvent, render } from '@testing-library/react';
import NewsletterSettingsPage from '@/features/newsletter/settings/NewsletterSettingsPage';

const mocks = vi.hoisted(() => ({
  settings: undefined as Record<string, unknown> | undefined,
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
    getInstance: () => ({ error: vi.fn(), success: vi.fn() }),
  },
}));
vi.mock('@/features/newsletter/hooks/use-newsletter-module', () => ({
  NEWSLETTER_QUERY_KEY: 'newsletter',
  useNewsletterService: () => async () => null,
  useNewsletterSettings: () => ({ data: mocks.settings }),
  useNewsletterUsage: () => ({ data: { plan: 'free' } }),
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
});
