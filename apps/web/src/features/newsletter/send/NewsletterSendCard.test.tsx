import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { viewerKeyPart } from '@hooks/auth/use-authed-query/use-authed-query';
import type { Newsletter } from '@models/content/newsletter.model';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NewsletterSendCard from '@/features/newsletter/send/NewsletterSendCard';

const mocks = vi.hoisted(() => ({
  controlSend: vi.fn(),
  error: vi.fn(),
  getEmailPreview: vi.fn(),
  getSettings: vi.fn(),
  getSubscriberStats: vi.fn(),
  listSends: vi.fn(),
  patch: vi.fn(),
  sendIssue: vi.fn(),
  sendTest: vi.fn(),
  success: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => {
  const getService = async () => ({ patch: mocks.patch });
  return { useAuthedService: () => getService };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-1' }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/studio${path}` }),
}));

vi.mock('@services/content/newsletter-module.service', () => {
  const service = {
    controlSend: mocks.controlSend,
    getEmailPreview: mocks.getEmailPreview,
    getSettings: mocks.getSettings,
    getSubscriberStats: mocks.getSubscriberStats,
    listSends: mocks.listSends,
    sendIssue: mocks.sendIssue,
    sendTest: mocks.sendTest,
  };
  return { NewsletterModuleService: { getInstance: () => service } };
});

vi.mock('@services/content/newsletters.service', () => ({
  NewslettersService: { getInstance: vi.fn() },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => {
  const notifications = { error: mocks.error, success: mocks.success };
  return { NotificationsService: { getInstance: () => notifications } };
});

const SETTINGS = {
  brandId: 'brand-1',
  footerText: null,
  isAttributionEnabled: true,
  isWelcomeEnabled: false,
  paidPriceCredits: null,
  postalAddress: '123 Main St, Austin, TX 78701',
  replyTo: 'editor@example.com',
  senderName: 'Studio',
  welcomeBody: null,
  welcomeSubject: null,
};

const STATS = {
  active: 3,
  bounced: 0,
  complained: 0,
  pending: 1,
  total: 4,
  unsubscribed: 0,
};

const EMPTY_SENDS = {
  hasNext: false,
  hasPrevious: false,
  items: [],
  page: 1,
  pageSize: 50,
  total: 0,
  totalPages: 1,
};

function issue(overrides: Partial<Newsletter> = {}): Newsletter {
  return {
    accessLevel: 'public',
    content: 'Issue body',
    id: 'newsletter-1',
    status: 'approved',
    ...overrides,
  } as Newsletter;
}

function renderCard(
  newsletter: Newsletter,
  isDirty = false,
  queryClient = createTestQueryClient(),
) {
  return render(
    <NewsletterSendCard isDirty={isDirty} newsletter={newsletter} />,
    {
      wrapper: queryClientWrapper(queryClient),
    },
  );
}

function issueKey(userId: string, orgId: string) {
  return ['newsletter', 'newsletter-1', viewerKeyPart(userId, orgId)];
}

describe('NewsletterSendCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getEmailPreview.mockResolvedValue({
      html: '<!doctype html><html lang="en"><body><p>Preview body</p></body></html>',
      subject: 'Issue 1',
      text: 'Issue 1\n\nPreview body\n\n---\nUnsubscribe: #',
    });
    mocks.getSettings.mockResolvedValue(SETTINGS);
    mocks.getSubscriberStats.mockResolvedValue(STATS);
    mocks.listSends.mockResolvedValue(EMPTY_SENDS);
    mocks.sendIssue.mockResolvedValue({});
    mocks.sendTest.mockResolvedValue({ to: 'owner@example.com' });
  });

  it('sends an approved issue to the active subscribers', async () => {
    renderCard(issue());

    const send = await screen.findByRole('button', {
      name: 'Send to 3 subscribers',
    });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);

    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith('Sending started.'),
    );
    expect(mocks.sendIssue).toHaveBeenCalledWith('newsletter-1', {});
  });

  it('schedules an approved issue using the chosen local send time', async () => {
    renderCard(issue());
    await screen.findByRole('button', { name: 'Send to 3 subscribers' });
    fireEvent.change(screen.getByLabelText('Send later (optional)'), {
      target: { value: '2099-12-01T10:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule send' }));
    await waitFor(() =>
      expect(mocks.sendIssue).toHaveBeenCalledWith('newsletter-1', {
        scheduledFor: new Date('2099-12-01T10:00').toISOString(),
      }),
    );
  });

  it('rejects a send time in the past', async () => {
    renderCard(issue());
    await screen.findByRole('button', { name: 'Send to 3 subscribers' });
    fireEvent.change(screen.getByLabelText('Send later (optional)'), {
      target: { value: '2020-01-01T10:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule send' }));
    expect(mocks.sendIssue).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalled();
  });

  it('explains an empty audience and links to this brand’s subscribers', async () => {
    mocks.getSubscriberStats.mockResolvedValue({ ...STATS, active: 0 });
    renderCard(issue());
    expect(
      await screen.findByRole('button', { name: 'Send to 0 subscribers' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('link', { name: 'Manage subscribers' }),
    ).toHaveAttribute('href', '/acme/studio/newsletter/subscribers');
    expect(mocks.sendIssue).not.toHaveBeenCalled();
  });

  it("saves the access level into this viewer's cached issue only", async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(issueKey('user-1', 'org-1'), issue());
    queryClient.setQueryData(issueKey('user-2', 'org-1'), issue());
    mocks.patch.mockResolvedValue(issue({ accessLevel: 'paid' }));
    renderCard(issue(), false, queryClient);

    fireEvent.click(
      await screen.findByRole('combobox', {
        name: 'Who can read the full issue',
      }),
    );
    fireEvent.click(screen.getByRole('option', { name: 'Paid readers' }));

    await waitFor(() =>
      expect(
        queryClient.getQueryData<Newsletter>(issueKey('user-1', 'org-1'))
          ?.accessLevel,
      ).toBe('paid'),
    );
    expect(
      queryClient.getQueryData<Newsletter>(issueKey('user-2', 'org-1'))
        ?.accessLevel,
    ).toBe('public');
  });

  it('follows the access level of a refreshed copy of the issue', async () => {
    const { rerender } = renderCard(issue({ accessLevel: 'public' }));
    await screen.findByRole('button', { name: 'Preview email' });
    expect(
      screen.queryByRole('button', {
        name: 'Preview what non-paying readers get',
      }),
    ).not.toBeInTheDocument();

    rerender(
      <NewsletterSendCard
        isDirty={false}
        newsletter={issue({ accessLevel: 'paid' })}
      />,
    );

    expect(
      await screen.findByRole('button', {
        name: 'Preview what non-paying readers get',
      }),
    ).toBeInTheDocument();
  });

  it.each([
    [{ status: 'draft' }, false, 'Approve the issue before sending.'],
    [{ content: '  ' }, false, 'Add content before sending.'],
    [{}, true, 'Save your changes before sending.'],
  ] as const)(
    'explains why %o cannot be sent yet',
    async (overrides, isDirty, reason) => {
      renderCard(issue(overrides as Partial<Newsletter>), isDirty);

      expect(
        await screen.findByRole('button', { name: 'Send to 3 subscribers' }),
      ).toBeDisabled();
      expect(screen.getByText(reason)).toBeVisible();
    },
  );

  it('shows the progress of a running send with pause and cancel', async () => {
    mocks.listSends.mockResolvedValue({
      ...EMPTY_SENDS,
      items: [
        {
          id: 'send-1',
          newsletterId: 'newsletter-1',
          recipientCount: 3,
          scheduledFor: '2026-11-09T10:00:00.000Z',
          sentCount: 1,
          status: 'sending',
        },
      ],
      total: 1,
    });

    renderCard(issue());

    expect(await screen.findByText('1 of 3 sent')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cancel send' })).toBeVisible();
  });

  it('opens the email preview with desktop/mobile width, light/dark theme and plain-text toggles', async () => {
    renderCard(issue(), true);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Preview email' }),
    );

    await waitFor(() =>
      expect(mocks.getEmailPreview).toHaveBeenCalledWith('newsletter-1', false),
    );
    const frame = await screen.findByTitle('Email preview');
    expect(frame).toHaveAttribute('data-preview-viewport', 'desktop');
    expect(frame).toHaveAttribute('data-preview-theme', 'light');
    expect(frame.getAttribute('srcdoc')).toContain('data-gf-theme="light"');
    expect(
      screen.getByText(
        'Showing the last saved version. Save your changes to refresh the preview.',
      ),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('radio', { name: 'Mobile' }));
    expect(frame).toHaveAttribute('data-preview-viewport', 'mobile');

    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(frame).toHaveAttribute('data-preview-theme', 'dark');
    expect(frame.getAttribute('srcdoc')).toContain('data-gf-theme="dark"');

    fireEvent.click(screen.getByRole('radio', { name: 'Plain text' }));
    expect(screen.queryByTitle('Email preview')).not.toBeInTheDocument();
    expect(screen.getByText(/Preview body/)).toBeVisible();
    expect(screen.getByText(/Unsubscribe: #/)).toBeVisible();

    fireEvent.click(screen.getByRole('radio', { name: 'HTML' }));
    expect(screen.getByTitle('Email preview')).toBeVisible();
  });

  it('sends a test email to the signed-in member and blocks test sends while dirty', async () => {
    const { rerender } = renderCard(issue(), true);

    expect(
      await screen.findByRole('button', { name: 'Send me a test' }),
    ).toBeDisabled();

    rerender(<NewsletterSendCard isDirty={false} newsletter={issue()} />);
    const button = await screen.findByRole('button', {
      name: 'Send me a test',
    });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    await waitFor(() =>
      expect(mocks.sendTest).toHaveBeenCalledWith('newsletter-1'),
    );
    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith(
        'Test sent to owner@example.com.',
      ),
    );
  });

  it('blocks live and test sends with a link to Settings when postal address is missing', async () => {
    mocks.getSettings.mockResolvedValue({ ...SETTINGS, postalAddress: null });
    renderCard(issue());

    expect(
      await screen.findByText(
        /Add a postal address in Settings before sending test emails or issues\./,
      ),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute(
      'href',
      '/acme/studio/newsletter/settings',
    );
    expect(
      screen.getByRole('button', { name: 'Send me a test' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Send to 3 subscribers' }),
    ).toBeDisabled();
  });

  it('surfaces 4xx API errors instead of a generic failure message', async () => {
    mocks.sendIssue.mockRejectedValueOnce({
      response: {
        data: {
          message:
            'This send needs 3 emails and your plan has 1 left this month.',
        },
        status: 403,
      },
    });
    renderCard(issue());

    const send = await screen.findByRole('button', {
      name: 'Send to 3 subscribers',
    });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);

    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        'This send needs 3 emails and your plan has 1 left this month.',
      ),
    );
  });

  it('falls back to the generic failure message on 5xx errors', async () => {
    mocks.sendTest.mockRejectedValueOnce({
      response: {
        data: { message: 'Internal provider trace' },
        status: 500,
      },
    });
    renderCard(issue());

    const testButton = await screen.findByRole('button', {
      name: 'Send me a test',
    });
    await waitFor(() => expect(testButton).toBeEnabled());
    fireEvent.click(testButton);

    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith('That did not work. Try again.'),
    );
  });
});
