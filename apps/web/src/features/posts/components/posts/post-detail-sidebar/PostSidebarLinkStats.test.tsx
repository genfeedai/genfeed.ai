import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { PostStatus } from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PostSidebarLinkStats from './PostSidebarLinkStats';
import PostSidebarLinkTracking from './PostSidebarLinkTracking';

const mocks = vi.hoisted(() => ({
  getResults: vi.fn(),
  notifyError: vi.fn(),
  patch: vi.fn(),
  settings: { isLinkTrackingEnabled: true },
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => mocks,
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({ settings: mocks.settings }),
}));

vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.notifyError, success: vi.fn() }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

const buildPost = (post: Partial<IPost>) =>
  ({ id: 'post-1', status: PostStatus.DRAFT, ...post }) as IPost;

function renderTracking(post: Partial<IPost>) {
  const onSaved = vi.fn();
  render(<PostSidebarLinkTracking onSaved={onSaved} post={buildPost(post)} />, {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });
  return { onSaved };
}

function renderStats(post: Partial<IPost>) {
  render(
    <PostSidebarLinkStats
      post={buildPost({ status: PostStatus.PUBLIC, ...post })}
    />,
    { wrapper: queryClientWrapper(createTestQueryClient()) },
  );
}

describe("a post's links", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.settings = { isLinkTrackingEnabled: true };
    mocks.getResults.mockResolvedValue({
      totals: { clicks: 31, uniqueClicks: 17 },
    });
  });

  it('follows the organization until the post makes its own choice', () => {
    mocks.settings = { isLinkTrackingEnabled: false };
    renderTracking({});
    expect(screen.getByRole('switch')).not.toBeChecked();
  });

  it("keeps the post's own choice over the organization's", () => {
    mocks.settings = { isLinkTrackingEnabled: false };
    renderTracking({ isLinkTrackingEnabled: true });
    expect(screen.getByRole('switch')).toBeChecked();
  });

  it('saves the choice on the post and refreshes it', async () => {
    const { onSaved } = renderTracking({});

    await userEvent.click(screen.getByRole('switch'));

    expect(mocks.patch).toHaveBeenCalledWith('post-1', {
      isLinkTrackingEnabled: false,
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('tells the user when the choice was not saved', async () => {
    mocks.patch.mockRejectedValueOnce(new Error('down'));
    const { onSaved } = renderTracking({});

    await userEvent.click(screen.getByRole('switch'));

    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalled());
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('asks for the clicks of the live post, never of the scheduled one', async () => {
    renderTracking({ id: 'scheduled', status: PostStatus.SCHEDULED });
    renderStats({ id: 'live' });

    expect(await screen.findByText('31')).toBeVisible();
    expect(mocks.getResults.mock.calls.map(([query]) => query.postId)).toEqual([
      'live',
    ]);
  });

  it('shows the clicks of a published post', async () => {
    renderStats({});

    expect(await screen.findByText('31')).toBeVisible();
    expect(screen.getByText('17')).toBeVisible();
  });

  it('shows no zeros for a post published without tracking', async () => {
    mocks.getResults.mockResolvedValue({
      totals: { clicks: 0, uniqueClicks: 0 },
    });
    renderStats({ isLinkTrackingEnabled: false });

    await waitFor(() => expect(mocks.getResults).toHaveBeenCalled());
    expect(screen.queryByText('Clicks')).toBeNull();
  });

  it('keeps the clicks counted before tracking was turned off', async () => {
    renderStats({ isLinkTrackingEnabled: false });

    expect(await screen.findByText('31')).toBeVisible();
  });
});
