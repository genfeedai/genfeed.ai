import {
  CredentialPlatform,
  PostVisibility,
  ReleaseStatus,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import type {
  IChannelTarget,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ReleaseRailActions from '@/features/posts/rail/release-rail-actions';

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

function buildTarget(overrides: Partial<IChannelTarget> = {}): IChannelTarget {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    credentialId: 'credential-1',
    executionState: TargetExecutionState.PUBLISHED,
    id: 'target-1',
    isDeleted: false,
    platform: CredentialPlatform.INSTAGRAM,
    releaseId: 'release-1',
    settings: {},
    timezone: 'UTC',
    updatedAt: '2026-01-01T00:00:00.000Z',
    validationIssues: [],
    validationState: TargetValidationState.VALID,
    visibility: PostVisibility.PUBLIC,
    ...overrides,
  } as IChannelTarget;
}

function buildRelease(overrides: Partial<IReleaseGroup> = {}): IReleaseGroup {
  return {
    analyticsComparison: {
      metricDefinitions: [],
      releaseId: 'release-1',
      state: 'empty',
      targets: [],
    },
    baseContent: 'First line of copy\nSecond line',
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'release-1',
    isDeleted: false,
    media: [],
    organizationId: 'org-1',
    ownerId: 'user-1',
    status: ReleaseStatus.DRAFT,
    targets: [buildTarget()],
    timezone: 'UTC',
    title: 'Launch post',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as IReleaseGroup;
}

describe('ReleaseRailActions', () => {
  it('labels the variations link apart from the post link', () => {
    render(<ReleaseRailActions release={buildRelease()} />);
    expect(screen.getByRole('link', { name: 'Open post' })).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open post variations' }),
    ).toBeInTheDocument();
  });
});
