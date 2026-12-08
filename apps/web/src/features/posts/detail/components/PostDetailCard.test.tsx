import { IngredientCategory, PageScope, Platform } from '@genfeedai/contracts';
import type { IIngredient, IPost } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import PostDetailCard from '@/features/posts/detail/components/PostDetailCard';
import type { PostDetailCardProps } from '@/features/posts/props/post-detail-card.props';
import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockOpenDeleteConfirm = vi.fn();
const mockHandleSaveDescription = vi.fn();

let hookResult = {
  handleSaveDescription: mockHandleSaveDescription,
  hasAnalytics: false,
  isEditable: true,
  isGrokTweet: false,
  isParent: true,
  isSavingLocal: false,
  isTwitter: true,
  localIngredients: [],
  openDeleteConfirm: mockOpenDeleteConfirm,
  placeholder: 'Write something',
};

vi.mock('@/features/posts/detail/components/usePostDetailCard', () => ({
  usePostDetailCard: () => hookResult,
}));

// The body owns the composer surface; the enhancement bar renders as its footer.
vi.mock('@/features/posts/detail/components/PostDetailCardBody', () => ({
  default: ({ footer }: { footer?: ReactNode }) => (
    <div data-testid="card-body">{footer}</div>
  ),
}));

vi.mock('@/features/posts/components/card-footer/PostCardFooter', () => ({
  default: ({
    onGenerateIllustration,
  }: {
    onGenerateIllustration?: () => void;
  }) => (
    <div data-testid="card-footer">
      {onGenerateIllustration ? (
        <button onClick={onGenerateIllustration} type="button">
          Generate illustration
        </button>
      ) : null}
    </div>
  ),
}));

function buildProps(
  overrides: Partial<PostDetailCardProps> = {},
): PostDetailCardProps {
  return {
    autoSaveTimeoutsRef: { current: new Map<string, NodeJS.Timeout>() },
    carouselValidation: { errors: [], valid: true },
    currentDescriptionsRef: { current: new Map<string, string>() },
    currentLabelsRef: { current: new Map<string, string>() },
    descriptionValue: 'hello world',
    focusedPostId: null,
    getPostsService: vi.fn(),
    index: 0,
    isDraggable: true,
    lastSavedDescriptionsRef: { current: new Map<string, string>() },
    notificationsService: {},
    onDescriptionChange: vi.fn(),
    onDragEnd: vi.fn(),
    onDragStart: vi.fn(),
    onLabelChange: vi.fn(),
    onUpdateChild: vi.fn(),
    performAutoSaveForPost: vi.fn(),
    platform: Platform.TWITTER,
    post: {
      description: 'hello world',
      id: 'post-1',
      isDeleted: false,
    } as unknown as IPost,
    publishedDisplay: '',
    scope: PageScope.PUBLISHING,
    selectedMedia: [],
    setFocusedPostId: vi.fn(),
    ...overrides,
  } as unknown as PostDetailCardProps;
}

function buildDataTransfer() {
  return {
    effectAllowed: '',
    setData: vi.fn(),
  };
}

describe('PostDetailCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hookResult = {
      handleSaveDescription: mockHandleSaveDescription,
      hasAnalytics: false,
      isEditable: true,
      isGrokTweet: false,
      isParent: true,
      isSavingLocal: false,
      isTwitter: true,
      localIngredients: [],
      openDeleteConfirm: mockOpenDeleteConfirm,
      placeholder: 'Write something',
    };
  });

  it('renders the card body', () => {
    render(<PostDetailCard {...buildProps()} />);

    expect(screen.getByTestId('card-body')).toBeInTheDocument();
  });

  it('marks the card draggable when editable and draggable', () => {
    const { container } = render(<PostDetailCard {...buildProps()} />);

    expect(container.firstChild).toHaveAttribute('draggable', 'true');
  });

  it('is not draggable for a grok tweet', () => {
    hookResult = { ...hookResult, isGrokTweet: true };

    const { container } = render(<PostDetailCard {...buildProps()} />);

    expect(container.firstChild).toHaveAttribute('draggable', 'false');
  });

  it('is not draggable outside an editable scope', () => {
    hookResult = { ...hookResult, isEditable: false };

    const { container } = render(<PostDetailCard {...buildProps()} />);

    expect(container.firstChild).toHaveAttribute('draggable', 'false');
  });

  it('starts a drag with the post reorder payload', () => {
    const props = buildProps();
    const { container } = render(<PostDetailCard {...props} />);
    const dataTransfer = buildDataTransfer();

    fireEvent.dragStart(container.firstChild as HTMLElement, { dataTransfer });

    expect(dataTransfer.setData).toHaveBeenCalledWith(
      'application/x-post-reorder',
      'post-1',
    );
    expect(props.onDragStart).toHaveBeenCalledWith('post-1');
  });

  it('refuses to start a drag when the card is not editable', () => {
    hookResult = { ...hookResult, isEditable: false };
    const props = buildProps();
    const { container } = render(<PostDetailCard {...props} />);
    const dataTransfer = buildDataTransfer();

    fireEvent.dragStart(container.firstChild as HTMLElement, { dataTransfer });

    expect(dataTransfer.setData).not.toHaveBeenCalled();
    expect(props.onDragStart).not.toHaveBeenCalled();
  });

  it('dims the card when another post has focus', () => {
    const { container } = render(
      <PostDetailCard {...buildProps({ focusedPostId: 'other-post' })} />,
    );

    expect(container.firstChild).toHaveClass('opacity-80');
  });

  it('keeps the card fully opaque when it is the focused post', () => {
    const { container } = render(
      <PostDetailCard {...buildProps({ focusedPostId: 'post-1' })} />,
    );

    expect(container.firstChild).toHaveClass('opacity-100');
  });

  it('renders the card footer in an editable publisher scope', () => {
    render(<PostDetailCard {...buildProps()} />);

    expect(screen.getByTestId('card-footer')).toBeInTheDocument();
  });

  it('hides the card footer when the card is not editable', () => {
    hookResult = { ...hookResult, isEditable: false };

    render(<PostDetailCard {...buildProps()} />);

    expect(screen.queryByTestId('card-footer')).not.toBeInTheDocument();
  });

  it('offers an illustration on a post without video', () => {
    render(
      <PostDetailCard {...buildProps({ onGenerateIllustration: vi.fn() })} />,
    );

    expect(
      screen.getByRole('button', { name: 'Generate illustration' }),
    ).toBeInTheDocument();
  });

  it('hides the illustration on a post that carries a video', () => {
    const video = {
      category: IngredientCategory.VIDEO,
      id: 'video-1',
    } as IIngredient;

    render(
      <PostDetailCard
        {...buildProps({
          onGenerateIllustration: vi.fn(),
          selectedMedia: [video],
        })}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Generate illustration' }),
    ).not.toBeInTheDocument();
  });
});
