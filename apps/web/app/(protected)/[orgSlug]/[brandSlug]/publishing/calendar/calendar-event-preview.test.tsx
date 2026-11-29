import { CredentialPlatform, ReleaseStatus } from '@genfeedai/contracts';
import type { IPost, IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CalendarEventPreview from './calendar-event-preview';
import '@testing-library/jest-dom/vitest';

const postState = vi.hoisted(() => ({ post: null as unknown }));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { count?: number }) =>
    values?.count === undefined ? key : `${key}:${values.count}`,
}));
vi.mock('@/features/posts/release/use-release-target-post', async () => {
  const actual = await vi.importActual<
    typeof import('@/features/posts/release/use-release-target-post')
  >('@/features/posts/release/use-release-target-post');
  return {
    ...actual,
    useReleaseTargetPost: () => postState.post as IPost | null,
  };
});
vi.mock('@ui/posts/platform-preview/PlatformPreviewMedia', () => ({
  MediaTile: ({ item }: { item: { url?: string } }) => (
    <span data-testid="media-tile">{item.url}</span>
  ),
}));

function release(overrides: Partial<IReleaseGroup> = {}): IReleaseGroup {
  return {
    baseContent: '<p>Ten minutes early.</p>',
    id: 'release-1',
    media: [{ assetId: 'asset-1', kind: 'image', order: 0 }],
    scheduledAt: '2026-11-27T12:00:00.000Z',
    status: ReleaseStatus.FAILED,
    targets: [
      {
        credential: {
          externalAvatar: 'https://cdn.test/avatar.png',
          externalHandle: 'itsshaylamonroe',
          label: 'Shayla Monroe',
          platform: CredentialPlatform.INSTAGRAM,
        },
        id: 'target-1',
        platform: CredentialPlatform.INSTAGRAM,
      },
    ],
    title: 'City outfit',
    ...overrides,
  } as unknown as IReleaseGroup;
}

describe('CalendarEventPreview', () => {
  beforeEach(() => {
    postState.post = null;
  });

  it('shows a placeholder while the post media is still loading', () => {
    const { container } = render(<CalendarEventPreview release={release()} />);

    expect(screen.queryByTestId('media-tile')).toBeNull();
    expect(container.querySelector('[class*="aspect-"]')).not.toBeNull();
    expect(screen.getByText('Ten minutes early.')).toBeVisible();
    expect(screen.getByText('Shayla Monroe')).toBeVisible();
    expect(screen.getByText('failed')).toBeVisible();
  });

  it('shows the first slide of the post with its slide count', () => {
    postState.post = {
      description: 'Ten minutes early.',
      ingredients: [
        { id: 'asset-1', ingredientUrl: 'https://cdn.test/one.png' },
        { id: 'asset-2', ingredientUrl: 'https://cdn.test/two.png' },
      ],
    };

    render(
      <CalendarEventPreview
        release={release({
          media: [
            { assetId: 'asset-1', kind: 'image', order: 0 },
            { assetId: 'asset-2', kind: 'image', order: 1 },
          ],
        })}
      />,
    );

    expect(screen.getByTestId('media-tile')).toHaveTextContent(
      'https://cdn.test/one.png',
    );
    expect(screen.getByText('previewSlides:2')).toBeVisible();
  });

  it('shows the caption alone for a post with no media', () => {
    render(<CalendarEventPreview release={release({ media: [] })} />);

    expect(screen.queryByTestId('media-tile')).toBeNull();
    expect(screen.getByText('Ten minutes early.')).toBeVisible();
  });
});
