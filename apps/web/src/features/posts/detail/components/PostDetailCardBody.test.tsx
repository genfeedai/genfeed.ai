import type { IPost } from '@genfeedai/contracts/interfaces';
import { calculateTweetLength } from '@helpers/formatting/tweet-length/tweet-length.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailCardBody, {
  type PostDetailCardBodyProps,
} from '@/features/posts/detail/components/PostDetailCardBody';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    ({ tweetFieldLabel: 'Post' })[key] ?? key,
}));

vi.mock('@/components/editors/LazyRichTextEditor', () => ({
  default: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <div
      data-testid="rich-text-editor"
      data-value={value}
      onClick={() => onChange('<p>edited</p>')}
    />
  ),
}));

const storedHtml = '<p>First paragraph.</p><p>Second paragraph.</p>';

function buildProps(
  overrides: Partial<PostDetailCardBodyProps> = {},
): PostDetailCardBodyProps {
  return {
    currentDescriptionsRef: { current: new Map<string, string>() },
    currentLabelsRef: { current: new Map<string, string>() },
    descriptionValue: storedHtml,
    focusedPostId: null,
    hasAnalytics: false,
    index: 0,
    isEditable: true,
    isParent: true,
    isTwitter: true,
    localIngredients: [],
    onDescriptionChange: vi.fn(),
    placeholder: 'Write something',
    post: {
      description: storedHtml,
      id: 'post-1',
      isDeleted: false,
    } as unknown as IPost,
    ...overrides,
  };
}

describe('PostDetailCardBody', () => {
  it('distinguishes a reported zero from unavailable member statistics', () => {
    const props = buildProps({ isTwitter: false, hasAnalytics: true });
    const card = (linkedInMemberStatistics: unknown) => (
      <PostDetailCardBody
        {...props}
        post={
          {
            ...props.post,
            totalViews: 0,
            totalLikes: 6,
            totalComments: 0,
            analytics: { linkedInMemberStatistics },
          } as IPost
        }
      />
    );
    const { rerender } = render(
      card({ isAvailable: true, sends: 0, profileViews: 27 }),
    );
    expect(screen.getByText('sends')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText('27')).toBeInTheDocument();
    expect(screen.queryByText('impressions')).not.toBeInTheDocument();
    rerender(card({ isAvailable: false, reason: 'Reconnect LinkedIn.' }));
    expect(screen.getByText('Reconnect LinkedIn.')).toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
  });

  it('edits X posts in the rich text editor instead of exposing raw HTML', () => {
    const props = buildProps();
    render(<PostDetailCardBody {...props} />);

    expect(screen.getByTestId('rich-text-editor')).toHaveAttribute(
      'data-value',
      storedHtml,
    );
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(props.onDescriptionChange).not.toHaveBeenCalled();
  });

  it('formats an X Article stored as Markdown', () => {
    const props = buildProps({
      descriptionValue: 'Intro.\n\n## Heading\n\n| A |\n|---|\n| 1 |',
    });
    render(
      <PostDetailCardBody
        {...props}
        post={
          {
            ...props.post,
            platform: 'twitter',
            targetSettings: { postFormat: 'article' },
          } as IPost
        }
      />,
    );

    const value = screen
      .getByTestId('rich-text-editor')
      .getAttribute('data-value');
    expect(value).toContain('<p>Intro.</p>');
    expect(value).toContain('<h2>Heading</h2>');
    expect(value).toContain('<td>1</td>');
  });

  it('feeds the editor back exactly what it wrote, so typing keeps the caret', () => {
    // The editor writes `<br>` and link attributes the sanitizer would
    // rewrite; a rewritten value resets the document after every keystroke.
    const editorHtml =
      '<p>One<br>Two <a target="_blank" rel="noopener noreferrer nofollow" href="https://genfeed.ai">link</a></p>';
    render(
      <PostDetailCardBody {...buildProps({ descriptionValue: editorHtml })} />,
    );

    expect(screen.getByTestId('rich-text-editor')).toHaveAttribute(
      'data-value',
      editorHtml,
    );
  });

  it('counts X characters from the plain text, not the markup', () => {
    const plainLength = calculateTweetLength(stripHtmlToPlainText(storedHtml));
    render(<PostDetailCardBody {...buildProps()} />);

    expect(plainLength).toBeLessThan(storedHtml.length);
    expect(screen.getByText(`${plainLength}`)).toBeInTheDocument();
  });

  it('shows a neutral count for a stand-alone X post past 280 characters', () => {
    const long = 'x'.repeat(281);
    render(<PostDetailCardBody {...buildProps({ descriptionValue: long })} />);

    expect(screen.getByText('281')).toBeInTheDocument();
    expect(screen.queryByText(/281 \//)).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('records editor changes for autosave', () => {
    const props = buildProps();
    render(<PostDetailCardBody {...props} />);

    fireEvent.click(screen.getByTestId('rich-text-editor'));

    expect(props.onDescriptionChange).toHaveBeenCalledWith('<p>edited</p>');
    expect(props.currentDescriptionsRef.current.get('post-1')).toBe(
      '<p>edited</p>',
    );
  });

  it('shows a generated plain-text draft as one paragraph per block', () => {
    const generated = 'A.\n\nB.\n\nC.';
    render(
      <PostDetailCardBody
        {...buildProps({
          descriptionValue: generated,
          post: {
            description: generated,
            id: 'post-1',
            isDeleted: false,
          } as unknown as IPost,
        })}
      />,
    );

    const editorHtml =
      screen.getByTestId('rich-text-editor').getAttribute('data-value') ?? '';
    expect(editorHtml).toBe('<p>A.</p><p>B.</p><p>C.</p>');
    expect(stripHtmlToPlainText(editorHtml)).toBe(generated);
  });

  it('shows a plain-text draft as paragraphs in the read-only view', () => {
    const generated = 'A.\n\nB.\n\nC.';
    const { container } = render(
      <PostDetailCardBody
        {...buildProps({
          descriptionValue: generated,
          isEditable: false,
          post: {
            description: generated,
            id: 'post-1',
            isDeleted: false,
          } as unknown as IPost,
        })}
      />,
    );

    expect(container.querySelectorAll('p')).toHaveLength(3);
  });
});
