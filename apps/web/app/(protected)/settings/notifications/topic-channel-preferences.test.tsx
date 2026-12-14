import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import {
  GROWTH_DESK_CHANNEL_PREFERENCES,
  type INotificationPreference,
  type NotificationChannel,
  type NotificationTopic,
  USER_NOTIFICATION_CHANNELS,
} from '@genfeedai/contracts/interfaces';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TopicChannelPreferences from './topic-channel-preferences';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

const state = vi.hoisted(() => ({
  failLoadOnce: false,
  failSave: false,
  holdLoad: false,
  loadCalls: 0,
  saved: new Map<string, boolean>(),
}));

function buildRows(): INotificationPreference[] {
  const now = '2026-12-14T10:00:00.000Z';
  const rows: INotificationPreference[] = [];
  for (const { defaults, topic } of GROWTH_DESK_CHANNEL_PREFERENCES) {
    for (const channel of USER_NOTIFICATION_CHANNELS) {
      const key = `${topic}:${channel}`;
      rows.push({
        channel,
        createdAt: now,
        id: `pref-${key}`,
        isDeleted: false,
        isEnabled: state.saved.get(key) ?? defaults[channel],
        topic,
        updatedAt: now,
        userId: 'user-1',
      });
    }
  }
  return rows;
}

const mockUsersService = {
  findTopicChannelNotificationPreferences: async () => {
    state.loadCalls += 1;
    if (state.holdLoad) {
      return new Promise<INotificationPreference[]>(() => {});
    }
    if (state.failLoadOnce) {
      state.failLoadOnce = false;
      throw new Error('network error');
    }
    return buildRows();
  },
  patchTopicChannelNotificationPreference: async (
    topic: NotificationTopic,
    channel: NotificationChannel,
    isEnabled: boolean,
  ): Promise<INotificationPreference> => {
    if (state.failSave) {
      throw new Error('save failed');
    }
    state.saved.set(`${topic}:${channel}`, isEnabled);
    return {
      channel,
      createdAt: '2026-12-14T10:00:00.000Z',
      id: `pref-${topic}:${channel}`,
      isDeleted: false,
      isEnabled,
      topic,
      updatedAt: '2026-12-14T10:00:00.000Z',
      userId: 'user-1',
    };
  },
};

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => mockUsersService,
}));

describe('TopicChannelPreferences', () => {
  beforeEach(() => {
    state.failLoadOnce = false;
    state.failSave = false;
    state.holdLoad = false;
    state.loadCalls = 0;
    state.saved.clear();
  });

  it('renders all 3 growth desk topics across in-app, desktop, push and email and persists toggles', async () => {
    const user = userEvent.setup();
    render(<TopicChannelPreferences />, { wrapper: queryClientWrapper() });

    const draftsEmail = await screen.findByRole('switch', {
      name: 'Drafts ready for review — Email',
    });
    const draftsPush = screen.getByRole('switch', {
      name: 'Drafts ready for review — Push',
    });
    const briefEmail = screen.getByRole('switch', {
      name: 'Daily analytics brief — Email',
    });
    const newsDesktop = screen.getByRole('switch', {
      name: 'Discovery news — Desktop',
    });

    expect(draftsEmail).not.toBeChecked();
    expect(draftsPush).toBeChecked();
    expect(briefEmail).toBeChecked();
    expect(newsDesktop).toBeChecked();

    await user.click(draftsEmail);
    await waitFor(() =>
      expect(state.saved.get('publishing.drafts_ready:email')).toBe(true),
    );
    expect(draftsEmail).toBeChecked();

    await user.click(newsDesktop);
    await waitFor(() =>
      expect(state.saved.get('discovery.news:desktop')).toBe(false),
    );
    expect(newsDesktop).not.toBeChecked();
  });

  it('shows skeleton toggles while loading rather than off switches', () => {
    state.holdLoad = true;
    render(<TopicChannelPreferences />, { wrapper: queryClientWrapper() });

    expect(
      screen.getByRole('status', { name: 'Drafts ready for review — In-app' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('rolls back toggle state and shows an error alert when saving fails', async () => {
    state.failSave = true;
    const user = userEvent.setup();
    render(<TopicChannelPreferences />, { wrapper: queryClientWrapper() });

    const toggle = await screen.findByRole('switch', {
      name: 'Drafts ready for review — Email',
    });
    expect(toggle).not.toBeChecked();

    await user.click(toggle);

    expect(
      await screen.findByText(
        'Your notification channel preference could not be saved. Please try again.',
      ),
    ).toBeInTheDocument();
    expect(toggle).not.toBeChecked();
  });

  it('recovers from an initial load failure on retry', async () => {
    state.failLoadOnce = true;
    const user = userEvent.setup();
    render(<TopicChannelPreferences />, { wrapper: queryClientWrapper() });

    expect(
      await screen.findByText(
        'Notification channel preferences could not be loaded.',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));

    const toggle = await screen.findByRole('switch', {
      name: 'Daily analytics brief — Email',
    });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toBeChecked();
    expect(state.loadCalls).toBe(2);
  });
});
