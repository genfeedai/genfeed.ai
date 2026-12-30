import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  CredentialPlatform,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import type {
  IChannelTarget,
  IPost,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  makeRelease,
  makeTarget,
} from '@/components/previews/preview.test-helpers';
import AccountGrid from '@/features/posts/grid/account-grid';
import PublishingPostHoverPreview from '@/features/posts/library/publishing-post-hover-preview';
import ReleaseTargetPreview from '@/features/posts/release/release-target-preview';

const mocks = vi.hoisted(() => ({
  findOne: vi.fn(),
  listBrandAccountHealth: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: vi.fn(async () => 'token-123'),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: 'brand', orgSlug: 'org' }),
}));
vi.mock('@services/content/posts.service', () => ({
  PostsService: { getInstance: () => ({ findOne: mocks.findOne }) },
}));
vi.mock('@services/organization/credentials.service', () => ({
  CredentialsService: {
    getInstance: () => ({
      listBrandAccountHealth: mocks.listBrandAccountHealth,
      listPostingTimes: async () => [],
    }),
  },
}));
const getService = async () => ({ findOne: mocks.findOne });

const settings = { musicUsageAccepted: true, privacyLevel: 'public' };
const media = [
  {
    assetId: 'clip',
    kind: 'video',
    order: 0,
    url: 'https://cdn.example.com/clip.mp4',
  },
];

function tiktokTarget(overrides: Partial<IChannelTarget> = {}): IChannelTarget {
  return makeTarget({
    platform: CredentialPlatform.TIKTOK,
    scheduledAt: '2027-01-03T10:00:00.000Z',
    settings,
    ...overrides,
  });
}

function releaseWith(target: IChannelTarget): IReleaseGroup {
  return {
    ...makeRelease({ baseContent: 'A video', media }),
    id: 'release-1',
    scheduledAt: '2027-01-03T10:00:00.000Z',
    targets: [target],
  } as IReleaseGroup;
}

function renderInApp(ui: ReactElement): void {
  render(ui, { wrapper: queryClientWrapper(createTestQueryClient()) });
}

const REFUSED = 'This account cannot post to "Everyone".';

/** The level is refused, but the post was booked before that was checked. */
const bookedBeforeTheCheck = tiktokTarget({
  executionState: TargetExecutionState.SCHEDULED,
  validationState: TargetValidationState.VALID,
});
const draftWithUnknownLevels = tiktokTarget();
const bookedAndRefused = tiktokTarget({
  executionState: TargetExecutionState.SCHEDULED,
  validationIssues: [REFUSED],
  validationState: TargetValidationState.INVALID,
});

const showInDrawer = async (target: IChannelTarget) => {
  renderInApp(
    <ReleaseTargetPreview release={releaseWith(target)} target={target} />,
  );
  await screen.findByText('A video');
};
const showInHoverCard = async (target: IChannelTarget) => {
  renderInApp(
    <PublishingPostHoverPreview release={releaseWith(target)}>
      <a href="/post">Open post</a>
    </PublishingPostHoverPreview>,
  );
  fireEvent.focus(screen.getByRole('link', { name: 'Open post' }));
  await screen.findByText('A video');
};
const showInGrid = async (target: IChannelTarget) => {
  mocks.listBrandAccountHealth.mockResolvedValue([
    {
      credentialId: target.credentialId,
      handle: '@brand',
      label: 'Brand',
      platform: CredentialPlatform.TIKTOK,
      riskLevel: 'low',
      signals: {},
      state: 'healthy',
      thresholds: {},
    },
  ]);
  renderInApp(
    <AccountGrid
      brandId="brand-1"
      browserTimezone="UTC"
      isLoading={false}
      onSelectRelease={vi.fn()}
      reconnectHref="/settings/profile"
      releases={[releaseWith(target)]}
      selectedCredentialIds={[]}
    />,
  );
  await screen.findByTestId('account-grid-tile');
};

describe('the status of a TikTok post where its privacy levels are not known', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findOne.mockResolvedValue(null);
  });

  it.each([
    ['grid', 'refused', showInGrid, bookedBeforeTheCheck],
    ['grid', 'unknown', showInGrid, draftWithUnknownLevels],
    ['hover card', 'refused', showInHoverCard, bookedBeforeTheCheck],
    ['hover card', 'unknown', showInHoverCard, draftWithUnknownLevels],
    ['release drawer', 'refused', showInDrawer, bookedBeforeTheCheck],
    ['release drawer', 'unknown', showInDrawer, draftWithUnknownLevels],
  ])(
    'is never "Valid" in the %s for a level that is %s',
    async (_place, _level, show, target) => {
      await show(target);
      expect(screen.queryByText('Valid')).not.toBeInTheDocument();
    },
  );

  it.each([
    ['hover card', showInHoverCard],
    ['release drawer', showInDrawer],
  ])('is what the booking check stored, in the %s', async (_place, show) => {
    await show(bookedAndRefused);
    expect(screen.getByText('Blocked')).toBeInTheDocument();
  });

  it('gives the reason the booking check stored', async () => {
    await showInDrawer(bookedAndRefused);
    expect(screen.getByText(REFUSED)).toBeInTheDocument();
  });

  it('checks a single post by the settings it has', async () => {
    renderInApp(
      <PublishingPostHoverPreview
        post={
          {
            description: 'A video',
            id: 'post-1',
            ingredients: [{ category: 'VIDEO', id: 'clip' }],
            platform: CredentialPlatform.TIKTOK,
            targetSettings: settings,
          } as unknown as IPost
        }
      >
        <a href="/post">Open post</a>
      </PublishingPostHoverPreview>,
    );
    fireEvent.focus(screen.getByRole('link', { name: 'Open post' }));
    await screen.findByText('A video');
    expect(screen.queryByText('Blocked')).not.toBeInTheDocument();
    expect(screen.queryByText('Valid')).not.toBeInTheDocument();
  });
});
