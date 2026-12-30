import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewRuleRewrite from './ReviewRuleRewrite';

const server = vi.hoisted(() => ({
  notifyError: vi.fn(),
  rules: ['Sound friendly.'],
  suggestion: null as Record<string, unknown> | null,
  failure: null as unknown,
}));

const getService = async () => ({
  acceptRuleRewrite: async () => {
    if (server.failure) throw server.failure;
    server.rules = [server.suggestion?.rule as string];
    server.suggestion = null;
  },
  dismissRuleRewrite: async () => {
    server.suggestion = null;
  },
  findRuleRewrite: async () => server.suggestion,
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  useCollectionScope: () => ({ brandId: 'brand-1', organizationId: 'org-1' }),
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: server.notifyError }),
  },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const renderSection = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ReviewRuleRewrite />
    </QueryClientProvider>,
  );

const tap = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name }));

describe('ReviewRuleRewrite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    server.failure = null;
    server.rules = ['Sound friendly.'];
    server.suggestion = {
      id: 'suggestion-1',
      refusalCount: 3,
      rejectionReason: 'off_voice',
      replacesRule: 'Sound friendly.',
      rule: 'Write short, plain sentences.',
    };
  });

  it('shows why, the old rule and the new one, and saves on accept', async () => {
    renderSection();

    expect(
      await screen.findByText(
        'You refused 3 drafts because they did not sound like you.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Sound friendly.')).toBeTruthy();
    expect(screen.getByText('Write short, plain sentences.')).toBeTruthy();
    expect(server.rules).toEqual(['Sound friendly.']);

    await tap('Use the new rule');

    expect(
      await screen.findByText(
        'The new rule is saved. New drafts will follow it.',
      ),
    ).toBeTruthy();
    expect(server.rules).toEqual(['Write short, plain sentences.']);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the old rule and goes away', async () => {
    renderSection();

    await tap('Keep the old one');

    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    expect(server.rules).toEqual(['Sound friendly.']);
  });

  it('shows only the new rule when nothing is replaced', async () => {
    server.suggestion = { ...server.suggestion, replacesRule: null };
    renderSection();

    expect(await screen.findByText('New rule:')).toBeTruthy();
    expect(screen.queryByText('Now:')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Keep the rules as they are' }),
    ).toBeTruthy();
  });

  it('says so when the old rule changed meanwhile', async () => {
    server.failure = {
      response: { data: { errors: [{ status: '409', title: 'Conflict' }] } },
    };
    renderSection();

    await tap('Use the new rule');

    await waitFor(() =>
      expect(server.notifyError).toHaveBeenCalledWith(
        'The rule changed in the meantime, so nothing was replaced.',
      ),
    );
  });
});
