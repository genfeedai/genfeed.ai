import {
  CredentialPlatform,
  SocialWarmupEnrollmentState,
  SocialWarmupSignalSource,
  SocialWarmupSignalStatus,
} from '@genfeedai/contracts';
import {
  TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
  YOUTUBE_SOCIAL_WARMUP_BLUEPRINT,
} from '@genfeedai/contracts/api-types/contracts/social-warmup-blueprint.contract';
import type {
  ISocialWarmupEnrollment,
  ISocialWarmupSignal,
} from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SocialWarmupCheckItem from './SocialWarmupCheckItem';
import {
  collectSocialWarmupChecks,
  resolveWarmupCheck,
} from './social-warmup.helpers';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

function createEnrollment(
  overrides: Partial<ISocialWarmupEnrollment> = {},
): ISocialWarmupEnrollment {
  return {
    blueprintId: TIKTOK_SOCIAL_WARMUP_BLUEPRINT.id,
    blueprintVersion: TIKTOK_SOCIAL_WARMUP_BLUEPRINT.version,
    brandId: 'brand-1',
    completedItemIds: [],
    createdAt: '2026-08-08T10:00:00.000Z',
    credentialId: 'credential-1',
    currentPhaseId: TIKTOK_SOCIAL_WARMUP_BLUEPRINT.phases[0]?.id ?? 'phase',
    enrolledByUserId: 'user-1',
    events: [],
    hasPartialScopes: false,
    id: 'enrollment-1',
    isCredentialConnected: true,
    isDeleted: false,
    organizationId: 'org-1',
    signals: [],
    startedAt: '2026-08-08T10:00:00.000Z',
    state: SocialWarmupEnrollmentState.IN_PROGRESS,
    updatedAt: '2026-08-08T10:00:00.000Z',
    ...overrides,
  };
}

function getCheck(id: string) {
  const check = collectSocialWarmupChecks(TIKTOK_SOCIAL_WARMUP_BLUEPRINT).find(
    (item) => item.id === id,
  );
  if (!check) {
    throw new Error(`Missing blueprint check ${id}`);
  }
  return check;
}

describe('SocialWarmupCheckItem', () => {
  const onComplete = vi.fn();
  const onReopen = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function renderCheck(
    id: string,
    enrollment: ISocialWarmupEnrollment,
    props: { focusedCheckId?: string; isPending?: boolean } = {},
  ) {
    const check = resolveWarmupCheck(
      getCheck(id),
      enrollment,
      CredentialPlatform.TIKTOK,
    );
    return render(
      <SocialWarmupCheckItem
        check={check}
        onComplete={onComplete}
        onReopen={onReopen}
        platform={CredentialPlatform.TIKTOK}
        platformLabel="TikTok"
        {...props}
      />,
    );
  }

  it('collapses to the title, the description and one switch', () => {
    renderCheck('use-native-app-manually', createEnrollment());

    expect(
      screen.getByText(getCheck('use-native-app-manually').title),
    ).toBeInTheDocument();
    expect(
      screen.getByText(getCheck('use-native-app-manually').description),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /mark complete/i })).toBeNull();
    expect(screen.queryByText(/user_confirmed|you confirmed/i)).toBeNull();
    expect(screen.queryByText(/only you can confirm/i)).toBeNull();
  });

  it('confirms and reopens a manual step from its switch', async () => {
    const { unmount } = renderCheck(
      'use-native-app-manually',
      createEnrollment(),
    );
    const title = getCheck('use-native-app-manually').title;

    await userEvent.click(screen.getByRole('switch', { name: title }));
    expect(onComplete).toHaveBeenCalledWith('use-native-app-manually');
    expect(onReopen).not.toHaveBeenCalled();
    unmount();

    renderCheck(
      'use-native-app-manually',
      createEnrollment({ completedItemIds: ['use-native-app-manually'] }),
    );
    const confirmed = screen.getByRole('switch', { name: title });
    expect(confirmed).toBeChecked();
    await userEvent.click(confirmed);
    expect(onReopen).toHaveBeenCalledWith('use-native-app-manually');
  });

  it('keeps the switch of a step detected on the platform read-only and checked', () => {
    renderCheck(
      'observe-first-upload',
      createEnrollment({
        signals: [
          {
            brandId: 'brand-1',
            createdAt: '2026-08-10T11:00:00.000Z',
            enrollmentId: 'enrollment-1',
            evidence: {},
            id: 'signal-available',
            isDeleted: false,
            key: 'first-upload-platform-signal',
            observedAt: '2026-08-10T11:00:00.000Z',
            organizationId: 'org-1',
            source: SocialWarmupSignalSource.PLATFORM,
            status: SocialWarmupSignalStatus.AVAILABLE,
            updatedAt: '2026-08-10T11:00:00.000Z',
          },
        ],
      }),
    );

    const detected = screen.getByRole('switch', {
      name: getCheck('observe-first-upload').title,
    });
    expect(detected).toBeChecked();
    expect(detected).toBeDisabled();
  });

  it('explains where a platform check comes from and why it is not done once expanded', async () => {
    renderCheck(
      'observe-first-upload',
      createEnrollment({
        signals: [
          {
            brandId: 'brand-1',
            createdAt: '2026-08-10T11:00:00.000Z',
            enrollmentId: 'enrollment-1',
            evidence: {},
            id: 'signal-stale',
            isDeleted: false,
            key: 'first-upload-platform-signal',
            observedAt: '2026-08-10T11:00:00.000Z',
            organizationId: 'org-1',
            source: SocialWarmupSignalSource.PLATFORM,
            status: SocialWarmupSignalStatus.STALE,
            updatedAt: '2026-08-10T11:00:00.000Z',
          },
        ],
      }),
    );

    expect(screen.queryByText(/detected automatically/i)).toBeNull();
    await userEvent.click(
      screen.getByRole('button', {
        name: new RegExp(getCheck('observe-first-upload').title),
      }),
    );

    expect(
      screen.getByText('Detected automatically from TikTok.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/authorized tiktok evidence is stale/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', {
        name: getCheck('observe-first-upload').title,
      }),
    ).not.toBeChecked();
  });

  it('opens by itself when the unresolved-checks list points at it', () => {
    renderCheck('use-native-app-manually', createEnrollment(), {
      focusedCheckId: 'use-native-app-manually',
    });

    expect(
      screen.getByText(
        'Only you can confirm this one. TikTok does not share it with Genfeed.',
      ),
    ).toBeInTheDocument();
  });

  it('says a Genfeed-observed step is tracked from Genfeed posts', async () => {
    renderCheck('observe-genfeed-publish-activity', createEnrollment());
    await userEvent.click(
      screen.getByRole('button', {
        name: new RegExp(getCheck('observe-genfeed-publish-activity').title),
      }),
    );

    expect(
      screen.getByText('Tracked automatically from your Genfeed posts.'),
    ).toBeInTheDocument();
  });

  it('locks the switch while a change is being saved', () => {
    renderCheck('use-native-app-manually', createEnrollment(), {
      isPending: true,
    });

    expect(
      screen.getByRole('switch', {
        name: getCheck('use-native-app-manually').title,
      }),
    ).toBeDisabled();
  });
});

describe('YouTube analytics evidence', () => {
  function renderAnalytics(
    evidence: ISocialWarmupSignal['evidence'],
    status = SocialWarmupSignalStatus.AVAILABLE,
  ) {
    const check = collectSocialWarmupChecks(
      YOUTUBE_SOCIAL_WARMUP_BLUEPRINT,
    ).find((item) => item.id === 'snapshot-owned-video-analytics');
    if (!check) throw new Error('YouTube analytics check is missing');
    const enrollment = createEnrollment({
      blueprintId: YOUTUBE_SOCIAL_WARMUP_BLUEPRINT.id,
      blueprintVersion: YOUTUBE_SOCIAL_WARMUP_BLUEPRINT.version,
      signals: [
        {
          brandId: 'brand-1',
          createdAt: '2026-11-30T21:40:00.000Z',
          enrollmentId: 'enrollment-1',
          evidence,
          id: 'youtube-analytics-signal',
          isDeleted: false,
          key: 'owned-video-analytics-snapshot',
          observedAt: '2026-11-30T21:40:00.000Z',
          organizationId: 'org-1',
          source: SocialWarmupSignalSource.PLATFORM,
          status,
          updatedAt: '2026-11-30T21:40:00.000Z',
        },
      ],
    });
    return render(
      <SocialWarmupCheckItem
        check={resolveWarmupCheck(
          check,
          enrollment,
          CredentialPlatform.YOUTUBE,
        )}
        focusedCheckId={check.id}
        onComplete={vi.fn()}
        onReopen={vi.fn()}
        platform={CredentialPlatform.YOUTUBE}
        platformLabel="YouTube"
      />,
    );
  }

  it('shows real returned viewing metrics and keeps missing CTR unavailable', () => {
    renderAnalytics({
      value: {
        videos: [
          {
            id: 'owned-video-1',
            views: 6,
            averageViewDurationSeconds: 6,
            averageViewPercentage: 114.41,
          },
        ],
      },
    });
    expect(screen.getByText('Video owned-video-1')).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
    expect(screen.getByText('6 seconds')).toBeInTheDocument();
    expect(screen.getByText('114.41%')).toBeInTheDocument();
    expect(
      screen.getByText('Impressions click-through rate'),
    ).toBeInTheDocument();
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: 'Snapshot owned-video analytics' }),
    ).toBeDisabled();
  });

  it('preserves reported zero values', () => {
    renderAnalytics({
      value: {
        videos: [
          {
            id: 'owned-video-2',
            views: 0,
            averageViewDurationSeconds: 0,
            averageViewPercentage: 0,
            impressionsClickThroughRate: 0,
          },
        ],
      },
    });
    expect(screen.getByText('0 seconds')).toBeInTheDocument();
    expect(screen.getByText('0%')).toBeInTheDocument();
    expect(screen.getAllByText('0')).toHaveLength(2);
    expect(screen.queryByText('Unavailable')).toBeNull();
  });

  it('does not present old values as authorized when permission is limited', () => {
    renderAnalytics(
      { value: { videos: [{ id: 'old-video', views: 6 }] } },
      SocialWarmupSignalStatus.PERMISSION_LIMITED,
    );
    expect(screen.queryByText('Video old-video')).toBeNull();
    expect(screen.getByText(/permission is limited/i)).toBeInTheDocument();
  });

  it('ignores malformed provider evidence instead of rendering it', () => {
    renderAnalytics({
      value: { videos: [{ id: 'bad-video', views: 'not-a-number' }] },
    });
    expect(screen.queryByText('Video bad-video')).toBeNull();
    expect(screen.queryByText('not-a-number')).toBeNull();
  });
});

describe('TikTok account evidence', () => {
  function renderEvidence(
    id: string,
    evidence: ISocialWarmupSignal['evidence'],
    status = SocialWarmupSignalStatus.AVAILABLE,
    platform = CredentialPlatform.TIKTOK,
  ) {
    const check = getCheck(id);
    const enrollment = createEnrollment({
      signals: [
        {
          brandId: 'brand-1',
          createdAt: '2026-12-22T12:00:00.000Z',
          enrollmentId: 'enrollment-1',
          evidence,
          id: 'tiktok-signal',
          isDeleted: false,
          key: check.completionKey,
          observedAt: '2026-12-22T12:00:00.000Z',
          organizationId: 'org-1',
          source: SocialWarmupSignalSource.PLATFORM,
          status,
          updatedAt: '2026-12-22T12:00:00.000Z',
        },
      ],
    });
    return render(
      <SocialWarmupCheckItem
        check={resolveWarmupCheck(check, enrollment, platform)}
        focusedCheckId={check.id}
        onComplete={vi.fn()}
        onReopen={vi.fn()}
        platform={platform}
        platformLabel="TikTok"
      />,
    );
  }

  function valueFor(label: string) {
    return screen.getByText(label).nextElementSibling?.textContent;
  }

  it('shows the profile returned by TikTok', () => {
    renderEvidence('verify-profile-completeness', {
      value: {
        bioDescription: 'Content OS',
        displayName: 'Genfeed',
        isVerified: false,
        username: 'example',
      },
    });
    expect(valueFor('Display name')).toBe('Genfeed');
    expect(valueFor('Username')).toBe('@example');
    expect(valueFor('Bio')).toBe('Content OS');
    expect(valueFor('Verified')).toBe('No');
  });

  it('shows account counts, keeping zero apart from a missing count', () => {
    renderEvidence('snapshot-profile-statistics', {
      value: { followerCount: 1234, followingCount: 0, videoCount: 7 },
    });
    expect(valueFor('Followers')).toBe('1,234');
    expect(valueFor('Following')).toBe('0');
    expect(valueFor('Videos')).toBe('7');
    expect(valueFor('Likes')).toBe('Unavailable');
  });

  it('shows each public video with its statistics and a link to it', () => {
    renderEvidence('snapshot-public-videos', {
      value: {
        hasMore: false,
        videos: [
          {
            commentCount: 2,
            id: 'video-1',
            likeCount: 30,
            shareCount: 0,
            shareUrl: 'https://www.tiktok.com/@example/video/1',
            title: 'Launch clip',
            viewCount: 4500,
          },
        ],
      },
    });
    expect(valueFor('Views')).toBe('4,500');
    expect(valueFor('Likes')).toBe('30');
    expect(valueFor('Comments')).toBe('2');
    expect(valueFor('Shares')).toBe('0');
    expect(screen.getByRole('link', { name: 'Launch clip' })).toHaveAttribute(
      'href',
      'https://www.tiktok.com/@example/video/1',
    );
  });

  it('says when TikTok returned no public videos', () => {
    renderEvidence(
      'snapshot-public-videos',
      { value: { hasMore: false, videos: [] } },
      SocialWarmupSignalStatus.EMPTY,
    );
    expect(
      screen.getByText('TikTok returned no public videos for this account.'),
    ).toBeInTheDocument();
  });

  it('does not present old counts as authorized when permission is limited', () => {
    renderEvidence(
      'snapshot-profile-statistics',
      { value: { followerCount: 1234 } },
      SocialWarmupSignalStatus.PERMISSION_LIMITED,
    );
    expect(screen.queryByText('Followers')).toBeNull();
    expect(screen.getByText(/permission is limited/i)).toBeInTheDocument();
  });

  it('ignores malformed provider evidence instead of rendering it', () => {
    renderEvidence('snapshot-profile-statistics', {
      value: { followerCount: 'not-a-number' },
    });
    expect(screen.queryByText('Followers')).toBeNull();
    expect(screen.queryByText('not-a-number')).toBeNull();
  });

  it('leaves the same check on another platform alone', () => {
    renderEvidence(
      'verify-profile-completeness',
      { value: { username: 'example' } },
      SocialWarmupSignalStatus.AVAILABLE,
      CredentialPlatform.TWITTER,
    );
    expect(screen.queryByText('@example')).toBeNull();
  });
});
