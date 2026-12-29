import { Platform, TargetExecutionState } from '@genfeedai/contracts';
import type {
  IReviewInboxItem,
  IScheduledReleaseBatchReview,
} from '@genfeedai/contracts/interfaces';
import { nativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, Linking } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/contexts/theme-context', () => ({
  useMobileTheme: () => ({ colors: nativeThemeColors.dark }),
}));
vi.mock('@/contexts/auth-context', () => {
  const getToken = vi.fn().mockResolvedValue('test-token');
  return {
    useMobileAuth: () => ({ getToken, isLoaded: true, isSignedIn: true }),
  };
});
vi.mock('@/services/api/request-scope', () => ({
  loadRequestScope: vi
    .fn()
    .mockResolvedValue({ brandId: 'brand-1', organizationId: 'org-1' }),
}));
vi.mock('@/services/notifications.service', () => ({
  notificationsService: { offerPush: vi.fn() },
}));
vi.mock('@/services/api/review-inbox.service', () => ({
  reviewInboxService: {
    decide: vi.fn(),
    findBatch: vi.fn(),
    findPending: vi.fn(),
  },
}));
vi.mock('@/services/api/posts.service', () => ({
  postsService: { findScheduled: vi.fn(), generateDraft: vi.fn() },
  SCHEDULE_PAGE_SIZE: 100,
}));

import TabsLayout from '@/app/(protected)/(tabs)/_layout';
import Generate from '@/app/(protected)/(tabs)/generate';
import Schedule from '@/app/(protected)/(tabs)/schedule';
import BatchReview from '@/app/(protected)/batch/[approvalId]';
import Review from '@/app/(protected)/review';
import { StudioProvider } from '@/contexts/studio-context';
import { postsService } from '@/services/api/posts.service';
import { reviewInboxService } from '@/services/api/review-inbox.service';
import { notificationsService } from '@/services/notifications.service';

const decide = vi.mocked(reviewInboxService.decide);
const findBatch = vi.mocked(reviewInboxService.findBatch);
const findPending = vi.mocked(reviewInboxService.findPending);
const findScheduled = vi.mocked(postsService.findScheduled);
const generateDraft = vi.mocked(postsService.generateDraft);
const dismissTo = vi.fn();
const push = vi.fn();

function reviewItem(overrides: Partial<IReviewInboxItem> = {}) {
  return {
    actionTitle: 'Publish launch post',
    id: 'item-1',
    isResolvable: true,
    preview: { caption: '<p>We shipped</p>', mediaUrl: null },
    reasons: [],
    ...overrides,
  } as IReviewInboxItem;
}

function batchOf(status: IScheduledReleaseBatchReview['status']) {
  return {
    data: {
      approvalId: 'appr-1',
      posts: [0, 1].map((index) => ({
        index,
        isRemoved: false,
        media: [],
        platform: 'twitter',
        text: `Text ${index}`,
        title: `Title ${index}`,
      })),
      status,
      total: 2,
    } as unknown as IScheduledReleaseBatchReview,
  };
}

async function pressAlertButton(text: string) {
  const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)?.[2];
  await act(async () => {
    buttons?.find((button) => button.text === text)?.onPress?.();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useRouter).mockReturnValue({
    push,
    dismissTo,
  } as unknown as ReturnType<typeof useRouter>);
  vi.mocked(useLocalSearchParams).mockReturnValue({ approvalId: 'appr-1' });
});
afterEach(cleanup);

describe('Review', () => {
  it('approves only after the user confirms, then drops the item', async () => {
    findPending
      .mockResolvedValueOnce({ data: [reviewItem()] })
      .mockResolvedValue({ data: [] });
    render(<Review />);
    expect(await screen.findByText('We shipped')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Approve Publish launch post'));
    expect(decide).not.toHaveBeenCalled();
    await pressAlertButton('Approve');

    expect(decide).toHaveBeenCalledWith('test-token', {
      decision: 'approve',
      itemId: 'item-1',
    });
    expect(await screen.findByText('Nothing to review')).toBeTruthy();
    expect(notificationsService.offerPush).toHaveBeenCalledWith('test-token');
  });

  it('keeps the list and says why a decision failed', async () => {
    findPending.mockResolvedValue({ data: [reviewItem()] });
    decide.mockRejectedValue(new Error('Only an admin can do this.'));
    render(<Review />);
    fireEvent.click(await screen.findByLabelText('Reject Publish launch post'));
    await pressAlertButton('Reject');

    expect(await screen.findByText('Only an admin can do this.')).toBeTruthy();
    expect(notificationsService.offerPush).not.toHaveBeenCalled();
    expect(screen.getByText('We shipped')).toBeTruthy();
  });

  it('opens a batch instead of approving it unseen', async () => {
    findPending.mockResolvedValue({
      data: [reviewItem({ approvalId: 'appr-1', batchCount: 2 })],
    });
    render(<Review />);
    fireEvent.click(await screen.findByText('Review 2 posts'));

    expect(push).toHaveBeenCalledWith('/batch/appr-1');
    expect(screen.queryByText('Approve')).toBeNull();
  });

  it('turns the buttons off when the user may not decide', async () => {
    findPending.mockResolvedValue({
      data: [reviewItem({ isResolvable: false })],
    });
    render(<Review />);

    const approve = await screen.findByLabelText('Approve Publish launch post');
    expect(approve.hasAttribute('disabled')).toBe(true);
  });
});

describe('BatchReview', () => {
  it('schedules the batch without the posts the user removed', async () => {
    findBatch.mockResolvedValue(batchOf('pending'));
    decide.mockResolvedValue({
      scheduled: { created: 1, failed: 0 },
    } as Awaited<ReturnType<typeof reviewInboxService.decide>>);
    render(<BatchReview />);
    fireEvent.click(await screen.findByLabelText('Remove post 2'));
    fireEvent.click(screen.getByText('Schedule 1'));
    await pressAlertButton('Schedule');

    expect(decide).toHaveBeenCalledWith('test-token', {
      decision: 'approve',
      excludedIndexes: [1],
      itemId: 'mcp_approval:appr-1',
    });
    await waitFor(() => expect(dismissTo).toHaveBeenCalledWith('/review'));
  });

  it('cannot schedule when every post is removed', async () => {
    findBatch.mockResolvedValue(batchOf('pending'));
    render(<BatchReview />);
    fireEvent.click(await screen.findByLabelText('Remove post 1'));
    fireEvent.click(screen.getByLabelText('Remove post 2'));

    expect(screen.getByLabelText('Schedule 0').hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('offers no decision once the batch is settled', async () => {
    findBatch.mockResolvedValue(batchOf('scheduled'));
    render(<BatchReview />);
    await screen.findByText('Title 0');

    expect(screen.queryByText('Decline all')).toBeNull();
    expect(screen.queryByLabelText('Remove post 1')).toBeNull();
  });
});

describe('Schedule', () => {
  it('shows what is coming and why a recent post failed', async () => {
    findScheduled.mockImplementation(async (_token, _scope, options) => ({
      data: options.isNewestFirst
        ? [
            {
              description: 'Old news',
              id: 'post-2',
              scheduledDate: '2026-12-16T09:00:00.000Z',
              targetError: {
                code: 'expired',
                isRetryable: false,
                message: 'Reconnect LinkedIn.',
              },
              targetExecutionState: TargetExecutionState.FAILED,
            },
          ]
        : [
            {
              description: '<p>Big launch</p>',
              id: 'post-1',
              scheduledDate: '2026-12-18T09:00:00.000Z',
              targetExecutionState: TargetExecutionState.SCHEDULED,
              url: 'https://x.com/post/1',
            },
          ],
    }));
    render(<Schedule />);

    expect(await screen.findByText('Big launch')).toBeTruthy();
    expect(screen.getByText('Reconnect LinkedIn.')).toBeTruthy();
    fireEvent.click(screen.getByText('View post'));
    expect(Linking.openURL).toHaveBeenCalledWith('https://x.com/post/1');
  });

  it('shows a post the provider holds as a draft as a draft, not as published', async () => {
    findScheduled.mockImplementation(async (_token, _scope, options) => ({
      data: options.isNewestFirst
        ? [
            {
              description: 'Waiting on the provider',
              id: 'post-draft',
              isProviderDraft: true,
              platform: Platform.DEV_TO,
              scheduledDate: '2026-12-16T09:00:00.000Z',
              targetExecutionState: TargetExecutionState.PUBLISHED,
              url: 'https://dev.to/brand/draft-1',
            },
          ]
        : [],
    }));
    render(<Schedule />);

    expect(await screen.findByText('Waiting on the provider')).toBeTruthy();
    expect(screen.getByText(/, Draft on Dev\.to, not published$/)).toBeTruthy();
    expect(screen.queryByText(/Published$/)).toBeNull();
    expect(screen.queryByText('View post')).toBeNull();
    fireEvent.click(screen.getByText('Open draft'));
    expect(Linking.openURL).toHaveBeenCalledWith(
      'https://dev.to/brand/draft-1',
    );
  });

  it('leads to the posts that wait for review', async () => {
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ ...useRouter(), push });
    findScheduled.mockResolvedValue({ data: [] });
    render(<Schedule />);

    fireEvent.click(await screen.findByText('Review posts'));
    expect(push).toHaveBeenCalledWith('/review');
  });

  it('shows an error when nothing could be loaded', async () => {
    findScheduled.mockRejectedValue(new Error('Offline'));
    render(<Schedule />);

    expect(await screen.findByText('Offline')).toBeTruthy();
  });
});

describe('Generate', () => {
  it('writes a post draft and shows it', async () => {
    generateDraft.mockResolvedValue({
      description: 'We shipped.',
      postId: 'post-1',
    } as Awaited<ReturnType<typeof postsService.generateDraft>>);
    render(
      <StudioProvider>
        <Generate />
      </StudioProvider>,
    );
    fireEvent.click(screen.getByText('Filters'));
    fireEvent.click(screen.getByText('Post'));
    fireEvent.click(screen.getByLabelText('LinkedIn'));
    fireEvent.change(screen.getByPlaceholderText('What should the post say?'), {
      target: { value: ' Launch day ' },
    });
    fireEvent.click(screen.getByText('Write draft'));
    await pressAlertButton('Allow');

    expect(await screen.findByText('We shipped.')).toBeTruthy();
    expect(generateDraft).toHaveBeenCalledWith(
      'test-token',
      expect.objectContaining({ platform: 'linkedin', prompt: 'Launch day' }),
    );
  });
});

describe('ProtectedLayout', () => {
  it('gives each main screen a tab', () => {
    render(<TabsLayout />);

    for (const title of ['Agent', 'Library', 'Create', 'Calendar', 'Account']) {
      expect(screen.getByText(title)).toBeTruthy();
    }
  });
});

it('loads the month in local time and starts a post for the selected date', async () => {
  findScheduled.mockResolvedValue({ data: [] });
  render(<Schedule />);
  await screen.findByText('Upcoming');
  expect(screen.getAllByLabelText(/, 0 posts$/)).toHaveLength(7);
  fireEvent.click(screen.getByLabelText('Show month'));
  fireEvent.click(screen.getByLabelText('Show current week'));
  await screen.findByText('Upcoming');
  expect(screen.getAllByLabelText(/, 0 posts$/)).toHaveLength(7);
  fireEvent.click(screen.getByLabelText('Show month'));
  fireEvent.click(screen.getByLabelText('Next month'));
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  await waitFor(() =>
    expect(findScheduled).toHaveBeenCalledWith(
      'test-token',
      expect.anything(),
      {
        startDate: first.toISOString(),
        endDate: new Date(
          first.getFullYear(),
          first.getMonth() + 1,
          1,
          0,
          0,
          0,
          -1,
        ).toISOString(),
      },
    ),
  );
  fireEvent.click(screen.getByText('14'));
  fireEvent.click(screen.getByText('＋ New post'));
  first.setDate(14);
  expect(push).toHaveBeenCalledWith({
    pathname: '/compose',
    params: { day: String(first.getTime()) },
  });
});
