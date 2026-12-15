import { CredentialPlatform } from '@genfeedai/contracts';
import {
  PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
  PostFollowUpStatus,
  PostFollowUpSupport,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import type {
  AccountHealthSummary,
  IChannelTarget,
  IPostFollowUp,
} from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import ReleasePostFollowUps from './release-post-follow-ups';

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brands: state.includeOtherBrand
      ? [
          {
            id: 'brand-2',
            label: 'Founder',
            credentials: [
              {
                brandId: 'brand-2',
                id: 'personal',
                platform: 'twitter',
                isConnected: true,
                externalHandle: '@founder',
              },
              {
                brandId: 'brand-2',
                id: 'offline',
                platform: 'twitter',
                isConnected: false,
              },
              {
                brandId: 'brand-2',
                id: 'other',
                platform: 'linkedin',
                isConnected: true,
              },
            ],
          },
        ]
      : [],
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  cancel: vi.fn(),
  create: vi.fn(),
  error: vi.fn(),
  resolveManual: vi.fn(),
  success: vi.fn(),
}));

const state = { followUps: [] as IPostFollowUp[], includeOtherBrand: false };

vi.mock('@/features/posts/hooks/use-post-follow-ups', () => ({
  usePostFollowUps: () => ({
    approve: mocks.approve,
    cancel: mocks.cancel,
    create: mocks.create,
    followUps: state.followUps,
    isLoading: false,
    resolveManual: mocks.resolveManual,
  }),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.error, success: mocks.success }),
  },
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    asChild,
    children,
    isDisabled,
    label,
    onClick,
  }: {
    asChild?: boolean;
    children?: ReactNode;
    isDisabled?: boolean;
    label?: string;
    onClick?: () => void;
  }) =>
    asChild ? (
      <>{children}</>
    ) : (
      <button disabled={isDisabled} type="button" onClick={onClick}>
        {label ?? children}
      </button>
    ),
}));

vi.mock('@ui/primitives/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input {...props} />
  ),
}));

vi.mock('@ui/primitives/textarea', () => ({
  Textarea: (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => (
    <textarea {...props} />
  ),
}));

vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    onValueChange,
    value,
  }: {
    children?: ReactNode;
    onValueChange?: (value: string) => void;
    value?: string;
  }) => (
    <select
      onChange={(event) => onValueChange?.(event.target.value)}
      value={value}
    >
      <option value="" />
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children?: ReactNode }) => <>{children}</>,
  SelectItem: ({
    children,
    value,
  }: {
    children?: ReactNode;
    value: string;
  }) => <option value={value}>{children}</option>,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

const target = {
  executionState: 'published',
  id: 'post-1',
  platform: CredentialPlatform.TWITTER,
} as IChannelTarget;

function account(
  credentialId: string,
  platform: CredentialPlatform,
  handle: string,
): AccountHealthSummary {
  return { credentialId, handle, label: handle, platform } as never;
}

const accounts = [
  account('cred-x', CredentialPlatform.TWITTER, '@brand'),
  account('cred-li', CredentialPlatform.LINKEDIN, 'Brand'),
];

function followUp(overrides: Partial<IPostFollowUp> = {}): IPostFollowUp {
  return {
    action: PostFollowUpAction.QUOTE,
    approvalCurrent: false,
    attempts: 0,
    brandId: 'brand-1',
    commentary: 'More on this',
    delayMinutes: 60,
    delivery: 'api_attempt',
    destinationCredentialId: 'cred-x',
    id: 'follow-up-1',
    missedTimePolicy: PostFollowUpMissedTimePolicy.HOLD,
    organizationId: 'org-1',
    receipt: {},
    reviewFingerprint: 'fingerprint-1',
    sourcePostId: 'post-1',
    status: PostFollowUpStatus.AWAITING_APPROVAL,
    support: PostFollowUpSupport.UNVERIFIED,
    supportReason: 'X may refuse quotes on this plan.',
    ...overrides,
  } as IPostFollowUp;
}

function renderPanel() {
  return render(
    <ReleasePostFollowUps
      accountHealth={accounts}
      brandId="brand-1"
      target={target}
    />,
  );
}

describe('ReleasePostFollowUps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.followUps = [];
    state.includeOtherBrand = false;
    mocks.create.mockResolvedValue(followUp());
    mocks.approve.mockResolvedValue(followUp());
    mocks.cancel.mockResolvedValue(followUp());
    mocks.resolveManual.mockResolvedValue(followUp());
  });

  it('shows the saved destination and late window before approval', () => {
    state.followUps = [
      followUp({
        missedTimePolicy: PostFollowUpMissedTimePolicy.PUBLISH_LATE,
        missedTimeWindowMinutes: 45,
      }),
    ];
    renderPanel();
    expect(
      screen.getByText(
        metaLineText('Account that posts it · @brand · twitter'),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(metaLineText('Send late for up to (minutes) · 45')),
    ).toBeVisible();
  });

  it('offers only quotes to another brand’s connected X account before publication', async () => {
    state.includeOtherBrand = true;
    render(
      <ReleasePostFollowUps
        accountHealth={accounts}
        brandId="brand-1"
        target={{ ...target, executionState: 'scheduled' } as IChannelTarget}
      />,
    );
    const [destination, action] = screen.getAllByRole('combobox');
    expect(
      Array.from((destination as HTMLSelectElement).options, (o) => o.value),
    ).toEqual(['', 'cred-x', 'cred-li', 'personal']);
    fireEvent.change(destination, { target: { value: 'personal' } });
    expect(
      Array.from((action as HTMLSelectElement).options, (o) => o.value),
    ).toEqual(['', 'quote']);
    fireEvent.change(action, { target: { value: 'quote' } });
    fireEvent.change(screen.getByLabelText('Your words'), {
      target: { value: 'My take' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Plan follow-up' }));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'quote',
          sourcePostId: 'post-1',
          destinationCredentialId: 'personal',
          delayMinutes: 60,
        }),
      ),
    );
  });

  it('plans a quote with the words, the delay and the missed-time policy', async () => {
    renderPanel();

    const [destination, action] = screen.getAllByRole('combobox');
    fireEvent.change(destination, { target: { value: 'cred-x' } });
    fireEvent.change(action, { target: { value: 'quote' } });
    fireEvent.change(screen.getByLabelText('Your words'), {
      target: { value: '  Worth a second look  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Plan follow-up' }));

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create).toHaveBeenCalledWith({
      action: 'quote',
      commentary: 'Worth a second look',
      delayMinutes: 60,
      destinationCredentialId: 'cred-x',
      missedTimePolicy: 'hold',
      sourcePostId: 'post-1',
    });
  });

  it('keeps Plan disabled until a quote has words', () => {
    renderPanel();

    const [destination, action] = screen.getAllByRole('combobox');
    fireEvent.change(destination, { target: { value: 'cred-x' } });
    fireEvent.change(action, { target: { value: 'quote' } });

    expect(
      screen.getByRole('button', { name: 'Plan follow-up' }),
    ).toBeDisabled();
  });

  it('offers a repost with no words box', () => {
    renderPanel();

    const [destination, action] = screen.getAllByRole('combobox');
    fireEvent.change(destination, { target: { value: 'cred-x' } });
    fireEvent.change(action, { target: { value: 'repost' } });

    expect(screen.queryByLabelText('Your words')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Plan follow-up' }),
    ).toBeEnabled();
  });

  it('approves exactly the version the person is looking at', async () => {
    state.followUps = [followUp()];
    renderPanel();

    expect(screen.getByText('Needs your approval')).toBeInTheDocument();
    expect(
      screen.getByText('Not confirmed for this account'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() =>
      expect(mocks.approve).toHaveBeenCalledWith(
        'follow-up-1',
        'fingerprint-1',
      ),
    );
  });

  it('says why an approval failed instead of failing silently', async () => {
    state.followUps = [followUp()];
    mocks.approve.mockRejectedValue(
      new Error('It changed since you reviewed it.'),
    );
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        'It changed since you reviewed it.',
      ),
    );
  });

  it('shows a manual task with the prepared words and a link to the network', async () => {
    state.followUps = [
      followUp({
        receipt: {
          manualTask: {
            composeUrl: 'https://x.com/intent/post?text=hi',
            copy: 'Prepared words',
            instruction: 'Post this by hand. X refused API quotes.',
          },
        },
        status: PostFollowUpStatus.MANUAL_TASK,
      }),
    ];
    renderPanel();

    expect(screen.getByText('Prepared words')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Open in the network/ }),
    ).toHaveAttribute('href', 'https://x.com/intent/post?text=hi');
    fireEvent.click(screen.getByRole('button', { name: 'Mark as posted' }));

    await waitFor(() =>
      expect(mocks.resolveManual).toHaveBeenCalledWith('follow-up-1', 'posted'),
    );
  });

  it('cancels a held follow-up and shows why it was held', async () => {
    state.followUps = [
      followUp({
        heldReason: 'The source did not publish in time.',
        status: PostFollowUpStatus.HELD,
      }),
    ];
    renderPanel();

    expect(
      screen.getByText('The source did not publish in time.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() =>
      expect(mocks.cancel).toHaveBeenCalledWith('follow-up-1'),
    );
  });

  it('asks for a connected account when there is none to post from', () => {
    render(
      <ReleasePostFollowUps
        accountHealth={[]}
        brandId="brand-1"
        target={target}
      />,
    );

    expect(
      screen.getByText(
        'Connect an X, LinkedIn or Instagram account to plan a follow-up.',
      ),
    ).toBeInTheDocument();
  });
});
