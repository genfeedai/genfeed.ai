import {
  CredentialPlatform,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { ICredential, IPost } from '@genfeedai/contracts/interfaces';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import PostSidebarDestination from '@/features/posts/components/posts/post-detail-sidebar/PostSidebarDestination';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: 'main', orgSlug: 'acme' }),
}));

const post = {
  id: 'post-1',
  platform: CredentialPlatform.TWITTER,
  scheduledDate: '2026-12-10T16:00:00.000Z',
  status: PostStatus.SCHEDULED,
} as Partial<IPost> as IPost;

const credential = {
  externalHandle: 'GenfeedAI',
  externalName: 'Genfeed.ai',
  platform: CredentialPlatform.TWITTER,
} as Partial<ICredential> as ICredential;

describe('PostSidebarDestination account links', () => {
  it('links the account name to the brand page and the handle to the profile', () => {
    render(
      <PostSidebarDestination
        credential={credential}
        isPublished={false}
        post={post}
      />,
    );

    const destination = screen.getByTestId('post-destination');
    expect(
      within(destination).getByRole('link', { name: 'Genfeed.ai' }),
    ).toHaveAttribute('href', '/acme/main/agent?settings=brand%2Fprofile');

    const handle = within(destination).getByRole('link', {
      name: '@GenfeedAI',
    });
    expect(handle).toHaveAttribute('href', 'https://x.com/GenfeedAI');
    expect(handle).toHaveAttribute('target', '_blank');
  });

  it('shows no links for a post without a connected account', () => {
    render(
      <PostSidebarDestination
        credential={undefined}
        isPublished={false}
        post={post}
      />,
    );

    expect(
      within(screen.getByTestId('post-destination')).queryByRole('link'),
    ).not.toBeInTheDocument();
  });
});

describe('PostSidebarDestination status', () => {
  it('says a published post is gone from its network', () => {
    render(
      <PostSidebarDestination
        credential={credential}
        isPublished
        post={
          {
            ...post,
            removedFromPlatformAt: '2026-12-24T12:00:00.000Z',
            status: PostStatus.PUBLIC,
            targetExecutionState: TargetExecutionState.PUBLISHED,
          } as IPost
        }
      />,
    );

    expect(
      within(screen.getByTestId('post-destination')).getByText('Deleted'),
    ).toBeInTheDocument();
  });

  it('says a scheduled post is still converting its video', () => {
    render(
      <PostSidebarDestination
        credential={credential}
        isPublished={false}
        post={
          {
            ...post,
            isConvertingVideo: true,
            targetExecutionState: TargetExecutionState.SCHEDULED,
          } as IPost
        }
      />,
    );

    expect(screen.getByText('Converting video')).toBeInTheDocument();
  });
});

describe('PostSidebarDestination channel picker', () => {
  const draft = {
    id: 'post-2',
    status: PostStatus.DRAFT,
  } as Partial<IPost> as IPost;
  const linkedin = {
    externalHandle: 'northwindai',
    externalName: 'Northwind',
    id: 'cred-li',
    platform: CredentialPlatform.LINKEDIN,
  } as Partial<ICredential> as ICredential;
  const genfeed = {
    externalHandle: 'northwind',
    externalName: 'Northwind',
    id: 'cred-gf',
    platform: CredentialPlatform.GENFEED,
  } as Partial<ICredential> as ICredential;

  it('offers the connected accounts on a draft with no channel and reports the pick', async () => {
    const onSelectChannel = vi.fn();
    render(
      <PostSidebarDestination
        channelOptions={[linkedin, genfeed]}
        credential={undefined}
        isPublished={false}
        onSelectChannel={onSelectChannel}
        post={draft}
      />,
    );

    const picker = screen.getByTestId('post-channel-picker');
    expect(within(picker).getByText('Choose a channel')).toBeInTheDocument();
    expect(within(picker).getAllByRole('radio')).toHaveLength(2);

    await userEvent.click(
      within(picker).getByRole('radio', {
        name: '@northwind, Genfeed profile',
      }),
    );

    expect(onSelectChannel).toHaveBeenCalledWith('cred-gf');
  });

  it('names the account instead once the post has one', () => {
    render(
      <PostSidebarDestination
        channelOptions={[linkedin, genfeed]}
        credential={linkedin}
        isPublished={false}
        onSelectChannel={vi.fn()}
        post={{ ...draft, credentialId: 'cred-li' } as IPost}
      />,
    );

    expect(screen.queryByTestId('post-channel-picker')).not.toBeInTheDocument();
    expect(screen.getByText('@northwindai')).toBeInTheDocument();
  });

  it('shows no picker when no account is connected or the post is published', () => {
    const { rerender } = render(
      <PostSidebarDestination
        channelOptions={[]}
        credential={undefined}
        isPublished={false}
        onSelectChannel={vi.fn()}
        post={draft}
      />,
    );
    expect(screen.queryByTestId('post-channel-picker')).not.toBeInTheDocument();

    rerender(
      <PostSidebarDestination
        channelOptions={[linkedin]}
        credential={undefined}
        isPublished
        onSelectChannel={vi.fn()}
        post={draft}
      />,
    );
    expect(screen.queryByTestId('post-channel-picker')).not.toBeInTheDocument();
  });
});
