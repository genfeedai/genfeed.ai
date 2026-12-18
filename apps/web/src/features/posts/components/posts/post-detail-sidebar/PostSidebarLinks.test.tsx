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
import PostSidebarLinks from './PostSidebarLinks';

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

function renderLinks(post: Partial<IPost>, isPublished = false) {
  const onSaved = vi.fn();
  render(
    <PostSidebarLinks
      isPublished={isPublished}
      onSaved={onSaved}
      post={{ id: 'post-1', status: PostStatus.DRAFT, ...post } as IPost}
    />,
    { wrapper: queryClientWrapper(createTestQueryClient()) },
  );
  return { onSaved };
}

describe('PostSidebarLinks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.settings = { isLinkTrackingEnabled: true };
    mocks.getResults.mockResolvedValue({
      totals: { clicks: 31, uniqueClicks: 17 },
    });
  });

  it('follows the organization until the post makes its own choice', () => {
    mocks.settings = { isLinkTrackingEnabled: false };
    renderLinks({});
    expect(screen.getByRole('switch')).not.toBeChecked();
  });

  it("keeps the post's own choice over the organization's", () => {
    mocks.settings = { isLinkTrackingEnabled: false };
    renderLinks({ isLinkTrackingEnabled: true });
    expect(screen.getByRole('switch')).toBeChecked();
  });

  it('saves the choice on the post and refreshes it', async () => {
    const { onSaved } = renderLinks({});

    await userEvent.click(screen.getByRole('switch'));

    expect(mocks.patch).toHaveBeenCalledWith('post-1', {
      isLinkTrackingEnabled: false,
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('tells the user when the choice was not saved', async () => {
    mocks.patch.mockRejectedValueOnce(new Error('down'));
    const { onSaved } = renderLinks({});

    await userEvent.click(screen.getByRole('switch'));

    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalled());
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows the clicks of a published post without the switch', async () => {
    renderLinks({ status: PostStatus.PUBLIC }, true);

    expect(await screen.findByText('31')).toBeInTheDocument();
    expect(screen.getByText('17')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('shows clicks next to the switch on a scheduled post', async () => {
    renderLinks({ status: PostStatus.SCHEDULED });

    expect(await screen.findByText('31')).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeInTheDocument();
  });

  it('asks for no clicks on a draft', () => {
    renderLinks({});
    expect(mocks.getResults).not.toHaveBeenCalled();
  });
});
