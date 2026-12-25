import {
  CredentialPlatform,
  PageScope,
  PostStatus,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PostDetailHeader from '@/features/posts/detail/components/PostDetailHeader';
import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, number>) =>
    ({
      askAgent: 'Ask Agent',
      delete: 'Delete',
      edit: 'Edit',
      expandingToThread: 'Expanding…',
      expandToThread: 'Expand to Thread',
      performance: 'Performance',
      postDetail: 'Post detail',
      preview: 'Preview',
      publishing: 'Publishing…',
      publishNow: 'Publish now',
      remix: 'Remix',
      repurpose: 'Repurpose',
      schedule: 'Schedule',
      scheduling: 'Scheduling…',
      threadLengthOption: `${values?.count} tweets`,
      threadLengthPrompt: 'Select thread length',
      viewLivePost: 'View live post',
    })[key] ?? key,
}));

vi.mock('@ui/layout/section-topbar/SectionTopbar', () => ({
  default: ({ actions, title }: { actions?: ReactNode; title: string }) => (
    <div data-testid="section-topbar">
      <h1 className="sr-only">{title}</h1>
      {actions}
    </div>
  ),
}));

// The overflow menu's real Radix internals need pointer events jsdom does not
// implement; flatten it like the other collection-actions consumers do so
// these tests assert the header's actions, not Radix's positioning.
vi.mock('@ui/collection/CollectionItemActions', () => ({
  default: ({
    primary,
    overflow,
  }: {
    primary?: ReactNode;
    overflow: Array<{
      id: string;
      label: string;
      href?: string;
      isDestructive?: boolean;
      isDisabled?: boolean;
      onSelect?: () => void;
    }>;
  }) => (
    <div>
      {primary}
      {overflow.map((action) =>
        action.href ? (
          <a href={action.href} key={action.id}>
            {action.label}
          </a>
        ) : (
          <button
            data-destructive={action.isDestructive || undefined}
            disabled={action.isDisabled}
            key={action.id}
            onClick={action.onSelect}
            type="button"
          >
            {action.label}
          </button>
        ),
      )}
    </div>
  ),
}));

function buildPost(overrides: Partial<IPost> = {}): IPost {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'post-1',
    isDeleted: false,
    label: 'Launch announcement',
    platform: CredentialPlatform.TWITTER,
    status: PostStatus.DRAFT,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as unknown as IPost;
}

function renderHeader(overrides: Partial<IPost> = {}, props = {}) {
  const onViewModeChange = vi.fn();
  const onDelete = vi.fn();
  const onExpandToThread = vi.fn();
  const onPublishNow = vi.fn();
  const onScheduleSave = vi.fn();

  render(
    <PostDetailHeader
      post={buildPost(overrides)}
      scope={PageScope.PUBLISHING}
      isPublished={false}
      hasChildren={false}
      viewMode="edit"
      onViewModeChange={onViewModeChange}
      onDelete={onDelete}
      remixHref="/acme/moonrise/playground?platform=twitter&sourcePostId=post-1"
      onExpandToThread={onExpandToThread}
      onPublishNow={onPublishNow}
      onScheduleSave={onScheduleSave}
      {...props}
    />,
  );

  return {
    onDelete,
    onExpandToThread,
    onPublishNow,
    onScheduleSave,
    onViewModeChange,
  };
}

describe('PostDetailHeader', () => {
  it('renders the standalone page title as a level-one heading', () => {
    renderHeader({}, { headingLevel: 1 });

    expect(
      screen.getByRole('heading', { level: 1, name: 'Launch announcement' }),
    ).toBeInTheDocument();
  });

  it('retains a level-two title inside an overlay', () => {
    renderHeader();

    expect(
      screen.getByRole('heading', { level: 2, name: 'Launch announcement' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('renders the post label as the heading', () => {
    renderHeader();

    expect(
      screen.getByRole('heading', { name: 'Launch announcement' }),
    ).toBeInTheDocument();
  });

  it('falls back to a platform label when the post has no label', () => {
    renderHeader({ label: undefined });

    expect(
      screen.queryByRole('heading', { name: 'Launch announcement' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Post detail')).toBeInTheDocument();
  });

  it('shows exactly one primary button: Publish now for an unscheduled draft', () => {
    renderHeader();

    expect(
      screen.getByRole('button', { name: 'Publish now' }),
    ).toBeInTheDocument();
  });

  it('switches the primary action to Schedule once the schedule draft is dirty', async () => {
    const user = userEvent.setup();
    const { onScheduleSave, onPublishNow } = renderHeader(
      {},
      { isScheduleDirty: true },
    );

    expect(
      screen.queryByRole('button', { name: 'Publish now' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Schedule' }));
    expect(onScheduleSave).toHaveBeenCalledTimes(1);
    expect(onPublishNow).not.toHaveBeenCalled();
  });

  it('disables Publish now while a blocking save runs', () => {
    renderHeader({}, { isPublishBlocked: true });
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
  });

  it('disables Schedule while a blocking save runs', () => {
    renderHeader({}, { isPublishBlocked: true, isScheduleDirty: true });
    expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
  });

  it('carries no primary action once the post is published', () => {
    renderHeader({}, { isPublished: true });

    expect(
      screen.queryByRole('button', { name: 'Publish now' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Schedule' }),
    ).not.toBeInTheDocument();
  });

  it('moves edit-only controls into the overflow menu', () => {
    renderHeader();

    expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
    const deleteButton = screen.getByRole('button', { name: 'Delete' });
    expect(deleteButton).toBeInTheDocument();
    expect(deleteButton).toHaveAttribute('data-destructive', 'true');
  });

  it('hides edit-only controls but keeps Delete once the post is published', () => {
    renderHeader({}, { isPublished: true });

    expect(
      screen.queryByRole('button', { name: 'Preview' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('toggles the view mode from the overflow menu', async () => {
    const user = userEvent.setup();
    const { onViewModeChange } = renderHeader();

    await user.click(screen.getByRole('button', { name: 'Preview' }));

    expect(onViewModeChange).toHaveBeenCalledWith('preview');
  });

  it('calls onDelete when the overflow delete action is pressed', async () => {
    const user = userEvent.setup();
    const { onDelete } = renderHeader();

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('offers expand-to-thread from the overflow for an editable twitter post without children', () => {
    renderHeader();

    expect(
      screen.getByRole('button', { name: 'Expand to Thread' }),
    ).toBeInTheDocument();
  });

  it('hides expand-to-thread once the post already has children', () => {
    renderHeader({}, { hasChildren: true });

    expect(
      screen.queryByRole('button', { name: 'Expand to Thread' }),
    ).not.toBeInTheDocument();
  });

  it('lists a live post link in the overflow when the platform url is present', () => {
    renderHeader({ platformUrl: 'https://x.com/post/1' });

    expect(
      screen.getByRole('link', { name: 'View live post' }),
    ).toHaveAttribute('href', 'https://x.com/post/1');
  });

  it('offers no live post link once the network lost the post', () => {
    renderHeader({
      platformUrl: 'https://x.com/post/1',
      removedFromPlatformAt: '2026-12-24T12:00:00.000Z',
    });

    expect(
      screen.queryByRole('link', { name: 'View live post' }),
    ).not.toBeInTheDocument();
  });

  it('offers remix, performance and agent links for public posts', () => {
    renderHeader({ status: PostStatus.PUBLIC }, { isPublished: true });

    expect(screen.getByRole('link', { name: 'Remix' })).toHaveAttribute(
      'href',
      '/acme/moonrise/playground?platform=twitter&sourcePostId=post-1',
    );
    expect(
      screen.getByRole('link', { name: 'Performance' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ask Agent' })).toBeInTheDocument();
  });
});

describe('PostDetailHeader composer preview ownership', () => {
  it('omits the duplicate overflow preview while retaining draft actions', () => {
    renderHeader({}, { showViewModeToggle: false });
    expect(
      screen.queryByRole('button', { name: 'Preview' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Publish now' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  describe('topbar placement', () => {
    it('puts page actions in the section topbar and drops the in-page title', () => {
      renderHeader({}, { placement: 'topbar' });

      const topbar = screen.getByTestId('section-topbar');
      expect(
        within(topbar).getByRole('button', { name: 'Delete' }),
      ).toBeInTheDocument();
      expect(screen.queryByText('Post detail')).not.toBeInTheDocument();
    });

    it('leaves publishing to the schedule in the sidebar', () => {
      renderHeader({}, { placement: 'topbar' });

      expect(
        screen.queryByRole('button', { name: 'Publish now' }),
      ).not.toBeInTheDocument();
    });
  });
});
