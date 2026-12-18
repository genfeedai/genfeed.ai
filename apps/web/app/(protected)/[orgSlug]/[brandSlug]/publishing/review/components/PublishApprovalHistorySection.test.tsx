import { loadMessages } from '@app-i18n/messages';
import {
  ActionOrigin,
  ContentFormat,
  PublishApprovalMethod,
  PublishApprovalPolicyId,
  PublishApprovalStatus,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { DEFAULT_LOCALE } from '@genfeedai/contracts/constants';
import type {
  IPublishApprovalHistoryItem,
  ITurboRunItem,
} from '@genfeedai/contracts/interfaces';
import { render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import PublishApprovalHistorySection from './PublishApprovalHistorySection';
import ReviewDetailPanelAside from './ReviewDetailPanelAside';

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/main${path}` }),
}));
vi.mock('./ReviewAssignmentPanel', () => ({ default: () => null }));

function renderEnglish(children: ReactNode) {
  return render(
    <NextIntlClientProvider
      locale={DEFAULT_LOCALE}
      messages={loadMessages(DEFAULT_LOCALE)}
      timeZone="UTC"
    >
      {children}
    </NextIntlClientProvider>,
  );
}

function historyItem(
  overrides: Partial<IPublishApprovalHistoryItem>,
): IPublishApprovalHistoryItem {
  return {
    actorLabel: 'Ada Lovelace',
    approvedAt: '2026-12-15T10:00:00.000Z',
    brandId: 'brand-1',
    brandLabel: 'Acme',
    id: 'approval-1',
    method: PublishApprovalMethod.APP,
    platforms: ['linkedin'],
    postId: 'post-1',
    postLabel: 'Launch post',
    scheduledAt: null,
    status: PublishApprovalStatus.PUBLISHED,
    ...overrides,
  };
}

describe('PublishApprovalHistorySection', () => {
  it('tells a yes given in Genfeed apart from one an agent reported', () => {
    renderEnglish(
      <PublishApprovalHistorySection
        error={null}
        items={[
          historyItem({}),
          historyItem({
            id: 'approval-2',
            method: PublishApprovalMethod.AGENT_REPORTED,
            postId: 'post-2',
            postLabel: 'Agent post',
          }),
        ]}
      />,
    );

    const inApp = screen.getByRole('row', { name: /Launch post/ });
    expect(within(inApp).getByText('Approved in Genfeed')).toBeVisible();
    expect(within(inApp).getByText('Published')).toBeVisible();

    const reported = screen.getByRole('row', { name: /Agent post/ });
    expect(within(reported).getByText('Agent reported a yes')).toBeVisible();
    expect(within(reported).getByText('Ada Lovelace')).toBeVisible();
    expect(within(reported).getByRole('link')).toHaveAttribute(
      'href',
      expect.stringContaining('post-2'),
    );
  });

  it('stays out of the way until something was approved', () => {
    renderEnglish(<PublishApprovalHistorySection error={null} items={[]} />);

    expect(screen.queryByText('Recently approved')).not.toBeInTheDocument();
  });

  it('says so when the history cannot be loaded', () => {
    renderEnglish(
      <PublishApprovalHistorySection error={new Error('offline')} items={[]} />,
    );

    expect(
      screen.getByText('Recent approvals could not be loaded.'),
    ).toBeVisible();
  });
});

describe('ReviewDetailPanelAside publish approval', () => {
  it('names how the open post was approved', () => {
    const item: ITurboRunItem = {
      createdAt: '2026-12-15T10:00:00.000Z',
      format: ContentFormat.IMAGE,
      id: 'item-1',
      platform: 'twitter',
      postId: 'post-1',
      publishApproval: {
        actorUserId: 'user-1',
        artifactVersionPinId: 'pin-1',
        brandId: 'brand-1',
        contextVersion: 1,
        createdAt: '2026-12-15T10:00:00.000Z',
        destinations: [],
        executedAt: null,
        id: 'approval-1',
        invalidatedAt: null,
        invalidationReason: null,
        operationId: 'operation-1',
        organizationId: 'org-1',
        policy: { id: PublishApprovalPolicyId.VERSION_BOUND_V1, version: 1 },
        postId: 'post-1',
        provenance: {
          isConfirmedInConversation: true,
          origin: ActionOrigin.MCP,
        },
        scheduleIntent: { kind: 'immediate' },
        scopeDigest: 'digest-1',
        status: PublishApprovalStatus.QUEUED,
        statusTransitions: [],
        updatedAt: '2026-12-15T10:00:00.000Z',
      },
      status: TurboRunItemStatus.COMPLETED,
      turboRunId: 'batch-1',
    };

    renderEnglish(
      <ReviewDetailPanelAside
        browserTimezone="UTC"
        formattedCreatedDate="15 Dec"
        formattedScheduledDate={null}
        isActioning={false}
        isReady={true}
        isSelected={false}
        item={item}
        onApprove={vi.fn()}
        onAssign={vi.fn()}
        onReject={vi.fn()}
        onRequestChanges={vi.fn()}
        onToggleSelect={vi.fn()}
        onUnassign={vi.fn()}
        reviewEvents={[]}
        statusLabel="Ready"
      />,
    );

    expect(screen.getByText('Agent reported a yes')).toBeVisible();
  });
});
