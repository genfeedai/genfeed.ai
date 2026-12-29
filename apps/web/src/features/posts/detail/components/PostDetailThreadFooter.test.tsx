import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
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
  default: ({
    onChange,
    placeholder,
    value,
  }: {
    onChange: (value: string) => void;
    placeholder?: string;
    value: string;
  }) => (
    <textarea
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      value={value}
    />
  ),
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
    handleAddReply: vi.fn().mockResolvedValue(undefined),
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

const replyBox = () =>
  within(
    screen.getByRole('group', { name: 'Next post in the thread' }),
  ).getByRole('textbox');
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
    expect(addButton()).toHaveClass('normal-case');
  });

  it('adds the typed reply, not placeholder text, and clears the box', async () => {
    const handleAddReply = vi.fn().mockResolvedValue(undefined);
    render(<PostDetailThreadFooter {...buildProps({ handleAddReply })} />);

    fireEvent.change(replyBox(), {
      target: { value: '<p>Second <strong>thought</strong></p>' },
    });
    fireEvent.click(addButton());

    await waitFor(() => expect(replyBox()).toHaveValue(''));
    expect(handleAddReply).toHaveBeenCalledWith(
      '<p>Second <strong>thought</strong></p>',
    );
  });

  it('submits with Cmd+Enter', async () => {
    const handleAddReply = vi.fn().mockResolvedValue(undefined);
    render(<PostDetailThreadFooter {...buildProps({ handleAddReply })} />);

    fireEvent.change(replyBox(), { target: { value: 'Via keyboard' } });
    fireEvent.keyDown(replyBox(), { key: 'Enter', metaKey: true });

    await waitFor(() =>
      expect(handleAddReply).toHaveBeenCalledWith('Via keyboard'),
    );
  });

  it('keeps the draft when adding fails', async () => {
    const handleAddReply = vi.fn().mockRejectedValue(new Error('boom'));
    render(<PostDetailThreadFooter {...buildProps({ handleAddReply })} />);

    fireEvent.change(replyBox(), { target: { value: 'Keep me' } });
    fireEvent.click(addButton());

    await waitFor(() => expect(handleAddReply).toHaveBeenCalled());
    await waitFor(() => expect(addButton()).not.toBeDisabled());
    expect(replyBox()).toHaveValue('Keep me');
  });

  it('keeps the button disabled while the editor holds only empty paragraphs', () => {
    render(<PostDetailThreadFooter {...buildProps()} />);

    fireEvent.change(replyBox(), { target: { value: '<p></p><p> </p>' } });

    expect(addButton()).toBeDisabled();
  });

  it('carries the number the next post gets in the thread', () => {
    render(<PostDetailThreadFooter {...buildProps({ nextPosition: 3 })} />);

    expect(screen.getByText('3')).toBeVisible();
  });

  it('blocks a reply over the X limit', () => {
    render(<PostDetailThreadFooter {...buildProps()} />);

    fireEvent.change(replyBox(), { target: { value: 'a'.repeat(281) } });

    expect(addButton()).toBeDisabled();
    expect(screen.getByText('281 / 280')).toBeInTheDocument();
  });
});
