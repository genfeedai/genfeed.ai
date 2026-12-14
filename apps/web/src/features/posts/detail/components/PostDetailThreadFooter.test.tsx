import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailThreadFooter, {
  type PostDetailThreadFooterProps,
} from '@/features/posts/detail/components/PostDetailThreadFooter';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    ({
      addReply: 'Add reply',
      grokTab: '@grok',
      replyAria: 'Next post in the thread',
      replyPlaceholder: 'Add another post to the thread…',
      replyTab: 'Reply',
    })[key] ?? key,
}));

vi.mock('@/components/editors/LazyRichTextEditor', () => ({
  default: () => null,
}));

function buildProps(
  overrides: Partial<PostDetailThreadFooterProps> = {},
): PostDetailThreadFooterProps {
  return {
    autoSaveRefs: {
      currentDescriptions: { current: new Map() },
      timeouts: { current: new Map() },
    },
    canAddFirstComment: false,
    canAddThread: true,
    childDescriptions: new Map(),
    firstCommentPost: null,
    grokQuestion: null,
    handleAddThreadPosts: vi.fn().mockResolvedValue(undefined),
    handleSetGrokQuestion: vi.fn(),
    handleToggleFirstComment: vi.fn(),
    handleToggleGrokFeedback: vi.fn(),
    handleUpdateChild: vi.fn(),
    isLastChildGrokTweet: false,
    isTogglingFirstComment: false,
    isTogglingGrok: false,
    performAutoSaveForPost: vi.fn(),
    setChildDescription: vi.fn(),
    ...overrides,
  };
}

const replyBox = () => screen.getByLabelText('Next post in the thread');
const addButton = () => screen.getByRole('button', { name: /Add reply/ });

describe('PostDetailThreadFooter reply composer', () => {
  it('starts empty, with the hint as a placeholder and the button disabled', () => {
    render(<PostDetailThreadFooter {...buildProps()} />);

    expect(replyBox()).toHaveValue('');
    expect(replyBox()).toHaveAttribute(
      'placeholder',
      'Add another post to the thread…',
    );
    expect(addButton()).toBeDisabled();
  });

  it('adds the typed reply, not placeholder text, and clears the box', async () => {
    const handleAddThreadPosts = vi.fn().mockResolvedValue(undefined);
    render(
      <PostDetailThreadFooter {...buildProps({ handleAddThreadPosts })} />,
    );

    fireEvent.change(replyBox(), { target: { value: '  Second thought  ' } });
    fireEvent.click(addButton());

    await waitFor(() => expect(replyBox()).toHaveValue(''));
    expect(handleAddThreadPosts).toHaveBeenCalledWith(['Second thought']);
  });

  it('submits with Cmd+Enter', async () => {
    const handleAddThreadPosts = vi.fn().mockResolvedValue(undefined);
    render(
      <PostDetailThreadFooter {...buildProps({ handleAddThreadPosts })} />,
    );

    fireEvent.change(replyBox(), { target: { value: 'Via keyboard' } });
    fireEvent.keyDown(replyBox(), { key: 'Enter', metaKey: true });

    await waitFor(() =>
      expect(handleAddThreadPosts).toHaveBeenCalledWith(['Via keyboard']),
    );
  });

  it('keeps the draft when adding fails', async () => {
    const handleAddThreadPosts = vi.fn().mockRejectedValue(new Error('boom'));
    render(
      <PostDetailThreadFooter {...buildProps({ handleAddThreadPosts })} />,
    );

    fireEvent.change(replyBox(), { target: { value: 'Keep me' } });
    fireEvent.click(addButton());

    await waitFor(() => expect(handleAddThreadPosts).toHaveBeenCalled());
    await waitFor(() => expect(addButton()).not.toBeDisabled());
    expect(replyBox()).toHaveValue('Keep me');
  });

  it('blocks a reply over the X limit', () => {
    render(<PostDetailThreadFooter {...buildProps()} />);

    fireEvent.change(replyBox(), { target: { value: 'a'.repeat(281) } });

    expect(addButton()).toBeDisabled();
    expect(screen.getByText('281 / 280')).toBeInTheDocument();
  });
});
