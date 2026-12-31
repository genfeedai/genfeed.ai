import { loadMessages } from '@app-i18n/messages';
import {
  ContentFormat,
  ReviewDecision,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import { PSEUDO_LOCALE } from '@genfeedai/contracts/constants';
import type {
  ITurboRunItem,
  ITurboRunSummary,
} from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  createTranslator,
  NextIntlClientProvider,
  type useMessages,
} from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewDecisionBarProps } from '@/props/publishing/review-queue.props';
import ReviewDecisionBar from './ReviewDecisionBar';
import ReviewDraftDetails from './ReviewDraftDetails';
import { getTurboRunOptionLabel } from './ReviewQueueView';
import {
  buildReviewItemTargetPreview,
  formatReviewItemStatus,
  getReviewItemTitle,
} from './review-item.helpers';
import { getReviewPerformanceLabel } from './review-performance';
import { formatReviewDate, getNextSameTime } from './review-schedule.helpers';

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));
vi.mock('@/components/brand-rules/BrandRuleProposals', () => ({
  default: () => null,
}));
vi.mock('./ReviewAssignmentPanel', () => ({ default: () => null }));

const messages: ReturnType<typeof useMessages> = loadMessages(PSEUDO_LOCALE);
const translate = createTranslator({
  locale: PSEUDO_LOCALE,
  messages,
  namespace: 'pages.publishing.review',
});
const item: ITurboRunItem = {
  turboRunId: 'batch-1',
  createdAt: '2026-10-23T12:00:00.000Z',
  format: ContentFormat.IMAGE,
  id: 'item-1',
  platform: 'twitter',
  status: TurboRunItemStatus.COMPLETED,
  postId: 'post-1',
};

const localized = (children: ReactNode) => (
  <NextIntlClientProvider
    locale={PSEUDO_LOCALE}
    messages={messages}
    timeZone="UTC"
  >
    {children}
  </NextIntlClientProvider>
);

const renderLocalized = (children: ReactNode) => render(localized(children));

function renderBar(overrides: Partial<ReviewDecisionBarProps> = {}) {
  const props: ReviewDecisionBarProps = {
    canDecide: true,
    hasFeedback: true,
    isBusy: false,
    onApprove: vi.fn(),
    onRefuse: vi.fn(),
    onRequestChanges: vi.fn(),
    ...overrides,
  };
  renderLocalized(<ReviewDecisionBar {...props} />);
  return props;
}

const tap = (key: string) =>
  fireEvent.click(screen.getByRole('button', { name: translate(key) }));

describe('Review messages through the real next-intl runtime', () => {
  it('sends the picked reason behind localized buttons', () => {
    const props = renderBar();
    tap('decision.approve');
    expect(props.onApprove).toHaveBeenCalledOnce();

    tap('decision.reject');
    expect(props.onRefuse).not.toHaveBeenCalled();
    tap('decision.reasons.off_voice');
    expect(props.onRefuse).toHaveBeenCalledExactlyOnceWith({
      reason: 'off_voice',
    });
  });

  it('says why a plain member cannot approve and still lets them refuse', () => {
    const props = renderBar({ approveBlockedReason: 'Only an owner.' });

    const approve = screen.getByRole('button', {
      name: translate('decision.approve'),
    });
    expect(approve).toBeDisabled();
    expect(screen.getByText('Only an owner.')).toBeVisible();
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(props.onApprove).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: translate('decision.reject') }),
    ).toBeEnabled();
  });

  it('blocks the new date step too once the viewer turns out not to approve', () => {
    const props = {
      canDecide: true,
      hasFeedback: true,
      isBusy: false,
      onApprove: vi.fn(),
      onRefuse: vi.fn(),
      onRequestChanges: vi.fn(),
      plannedDate: '2020-01-01T09:00:00.000Z',
    };
    const now = vi.spyOn(Date, 'now');
    const { rerender } = renderLocalized(<ReviewDecisionBar {...props} />);
    tap('decision.chooseTime');
    rerender(
      localized(
        <ReviewDecisionBar {...props} approveBlockedReason="Only an owner." />,
      ),
    );
    now.mockReturnValue(Date.now() + 60_000);

    expect(
      screen.getByRole('button', {
        name: translate('decision.approveFor', {
          date: formatReviewDate(
            getNextSameTime(props.plannedDate).toISOString(),
          ),
        }),
      }),
    ).toBeDisabled();
    expect(screen.getByText('Only an owner.')).toBeVisible();
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(props.onApprove).not.toHaveBeenCalled();
    tap('decision.cancel');
    expect(
      screen.getByRole('button', { name: translate('decision.reject') }),
    ).toBeEnabled();
    now.mockRestore();
  });

  it('localizes resolved decisions while keeping them non-actionable', () => {
    renderBar({
      canDecide: false,
      status: translate('decision.alreadyApproved'),
    });
    expect(
      screen.getByText(translate('decision.alreadyApproved')),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: translate('decision.approve') }),
    ).not.toBeInTheDocument();
  });

  it('localizes metadata, outcome and review history fallbacks', () => {
    renderLocalized(
      <ReviewDraftDetails
        canChange
        hasDatePicker
        isActioning={false}
        onAssign={vi.fn()}
        onPlanChange={vi.fn()}
        onUnassign={vi.fn()}
        plan={{ accounts: [], isSaved: false, network: null, picked: [] }}
        piece={{
          id: item.id,
          item: {
            ...item,
            postLastAttemptAt: '2026-10-23T12:00:00.000Z',
            reviewEvents: [
              {
                decision: ReviewDecision.REQUEST_CHANGES,
                reviewedAt: '2026-10-23T12:00:00.000Z',
              },
            ],
          },
          kind: 'draft',
          run: { id: 'batch-1' } as ITurboRunSummary,
        }}
      />,
    );
    for (const key of [
      'target.title',
      'detail.draft',
      'outcome.title',
      'history.title',
    ]) {
      expect(
        screen.getByRole('heading', { name: translate(key) }),
      ).toBeInTheDocument();
    }
    for (const key of [
      'history.decisions.request_changes',
      'history.unavailable',
      'outcome.lastAttempt',
    ]) {
      expect(screen.getByText(translate(key))).toBeInTheDocument();
    }
    expect(screen.getAllByText(translate('target.notChosen'))).toHaveLength(2);
  });

  it('localizes helper-generated statuses, performance, titles and preview content', () => {
    expect(formatReviewItemStatus(item, translate)).toBe(
      translate('status.ready'),
    );
    expect(
      formatReviewItemStatus(
        { ...item, reviewDecision: ReviewDecision.APPROVED },
        translate,
      ),
    ).toBe(translate('status.approved'));
    expect(getReviewPerformanceLabel('winning', translate)).toBe(
      translate('performance.winning'),
    );
    expect(getReviewItemTitle(item, translate)).toBe(
      translate('titles.draftPost'),
    );
    const preview = buildReviewItemTargetPreview(item, translate);
    expect(preview?.release.title).toBe(translate('titles.draftPost'));
    expect(preview?.target.settings.caption).toBe(
      translate('titles.draftPost'),
    );
    expect(
      getReviewItemTitle({ ...item, caption: 'User caption' }, translate),
    ).toBe('User caption');
  });

  it('interpolates batch counts and localized status without altering batch identity', () => {
    const batch: ITurboRunSummary = {
      id: 'batch-123456',
      brandId: 'brand-1',
      completedCount: 20,
      createdAt: item.createdAt,
      contentMix: {
        carouselPercent: 0,
        imagePercent: 100,
        reelPercent: 0,
        storyPercent: 0,
        videoPercent: 0,
      },
      failedCount: 0,
      items: [],
      pendingCount: 0,
      platforms: [],
      status: TurboRunStatus.COMPLETED,
      totalCount: 20,
    };
    expect(getTurboRunOptionLabel(batch, translate)).toBe(
      translate('queue.batchOptionWithStatus', {
        id: '123456',
        count: 20,
        status: translate('queue.batchStatus.COMPLETED'),
      }),
    );
    expect(getTurboRunOptionLabel(batch, translate)).not.toBe(
      '123456 · 20 items · completed',
    );
  });
});
