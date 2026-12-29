import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClipperResult } from '@/props/studio/clipper.props';
import ClipperResultCard from './ClipperResultCard';
import '@testing-library/jest-dom/vitest';

const pushSpy = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({
    push: pushSpy,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/brand${path}`,
  }),
}));

vi.mock('@ui/display/video-player/VideoPlayer', () => ({
  default: ({ ariaLabel, src }: { ariaLabel: string; src: string }) => (
    <div aria-label={ariaLabel} data-testid="video-player" role="img">
      {src}
    </div>
  ),
}));

function makeClip(overrides?: Partial<ClipperResult>): ClipperResult {
  return {
    id: 'clip-1',
    captionedVideoUrl: undefined,
    clipType: 'hook',
    duration: 30,
    endTime: 45,
    startTime: 15,
    status: 'pending',
    summary: 'A compelling viral moment',
    tags: ['ai', 'tech', 'startup'],
    title: 'Test Clip Title',
    videoUrl: undefined,
    viralityScore: 85,
    ...overrides,
  };
}

describe('ClipperResultCard', () => {
  const clipsService = {
    createEditorHandoff: vi.fn().mockResolvedValue({
      editorPath: '/editor/editor-1',
      editorProjectId: 'editor-1',
      videoUrl: 'https://cdn.example.com/video.mp4',
    }),
    createPublishHandoff: vi.fn().mockResolvedValue({
      payload: {
        assets: [
          {
            assetId: 'ingredient-1',
            mediaUrl: 'https://cdn.example.com/video.mp4',
            mimeType: 'video/mp4',
          },
        ],
        metadata: {
          clipperResultId: 'clip-1',
          ingredientId: 'ingredient-1',
          summary: 'Clip summary for publish handoff',
          title: 'My Great Clip',
        },
      },
    }),
    retryLibraryLink: vi.fn().mockResolvedValue({
      clipperResultId: 'clip-1',
      ingredientId: 'ingredient-1',
      status: 'linked',
    }),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should render clip title and summary', () => {
    render(
      <ClipperResultCard
        clip={makeClip({ duration: 3600, endTime: 3661.9, startTime: 61.9 })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getByText('Test Clip Title')).toBeInTheDocument();
    expect(screen.getByText('A compelling viral moment')).toBeInTheDocument();
    expect(screen.getByText('60:00')).toBeInTheDocument();
    expect(screen.getByText('1:01 → 61:01')).toBeInTheDocument();
  });

  it('should display the correct status badge', () => {
    render(
      <ClipperResultCard
        clip={makeClip({ status: 'extracting' })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getByText('Generating')).toBeInTheDocument();
  });

  it('previews a completed raw cut', () => {
    render(
      <ClipperResultCard
        clip={makeClip({
          mode: 'raw-cut',
          status: 'completed',
          videoUrl: 'https://cdn.example.com/raw-cut.mp4',
        })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getByText('Raw cut')).toBeInTheDocument();
    expect(screen.getByTestId('video-player')).toHaveTextContent(
      'https://cdn.example.com/raw-cut.mp4',
    );
    expect(
      screen.getByLabelText('Preview Test Clip Title'),
    ).toBeInTheDocument();
  });

  it('should show action buttons only when status is completed', () => {
    const { rerender } = render(
      <ClipperResultCard
        clip={makeClip({ status: 'pending' })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.queryByText('Edit')).not.toBeInTheDocument();
    expect(screen.queryByText('Publish')).not.toBeInTheDocument();

    rerender(
      <ClipperResultCard
        clip={makeClip({
          readiness: {
            blockingReasons: [],
            readyActions: ['download', 'edit', 'publish'],
            state: 'ready',
            terminal: true,
            terminalAt: '2026-06-30T00:00:00Z',
          },
          status: 'completed',
          videoUrl: 'https://cdn.example.com/video.mp4',
        })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getByText('Edit').closest('button')).toHaveClass(
      'min-h-11',
      'sm:min-h-8',
    );
    expect(screen.getByText('Publish').closest('button')).toHaveClass(
      'min-h-11',
      'sm:min-h-8',
    );
  });

  it('should create publish handoff before handing the draft to the Agent', async () => {
    render(
      <ClipperResultCard
        clip={makeClip({
          readiness: {
            blockingReasons: [],
            readyActions: ['download', 'edit', 'publish'],
            state: 'ready',
            terminal: true,
            terminalAt: '2026-06-30T00:00:00Z',
          },
          status: 'completed',
          summary: 'Clip summary for publish handoff',
          title: 'My Great Clip',
          videoUrl: 'https://cdn.example.com/video.mp4',
        })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    fireEvent.click(screen.getByText('Publish'));

    await waitFor(() =>
      expect(clipsService.createPublishHandoff).toHaveBeenCalledWith(
        'project-1',
        'clip-1',
      ),
    );
    expect(pushSpy).toHaveBeenCalledWith(
      expect.stringContaining('/acme/brand/agent/new?prompt='),
    );
    expect(pushSpy).toHaveBeenCalledWith(
      expect.stringContaining('My+Great+Clip'),
    );
  });

  it('should create editor handoff before navigating to the Editor project', async () => {
    render(
      <ClipperResultCard
        clip={makeClip({
          readiness: {
            blockingReasons: [],
            readyActions: ['download', 'edit', 'publish'],
            state: 'ready',
            terminal: true,
            terminalAt: '2026-06-30T00:00:00Z',
          },
          status: 'completed',
          videoUrl: 'https://cdn.example.com/video.mp4',
        })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    fireEvent.click(screen.getByText('Edit'));

    await waitFor(() =>
      expect(clipsService.createEditorHandoff).toHaveBeenCalledWith(
        'project-1',
        'clip-1',
      ),
    );
    expect(pushSpy).toHaveBeenCalledWith('/acme/brand/editor/editor-1');
  });

  it('should respect ready actions when readiness metadata is present', () => {
    render(
      <ClipperResultCard
        clip={makeClip({
          readiness: {
            blockingReasons: [],
            readyActions: ['download'],
            state: 'ready',
            terminal: true,
            terminalAt: '2026-06-30T00:00:00Z',
          },
          status: 'completed',
          videoUrl: 'https://cdn.example.com/video.mp4',
        })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.queryByText('Edit')).not.toBeInTheDocument();
    expect(screen.queryByText('Publish')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Download video')).toHaveClass(
      'min-h-11',
      'min-w-11',
      'sm:min-h-8',
      'sm:min-w-8',
    );
  });

  it('should display virality score', () => {
    render(
      <ClipperResultCard
        clip={makeClip({ viralityScore: 92 })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getByText('92')).toBeInTheDocument();
  });

  it('should display tags with a maximum of 3 visible', () => {
    render(
      <ClipperResultCard
        clip={makeClip({ tags: ['ai', 'tech', 'startup', 'viral', 'growth'] })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getByText('#ai')).toBeInTheDocument();
    expect(screen.getByText('#tech')).toBeInTheDocument();
    expect(screen.getByText('#startup')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
    expect(screen.queryByText('#viral')).not.toBeInTheDocument();
  });

  it('shows an In Library badge when the clip is linked', () => {
    render(
      <ClipperResultCard
        clip={makeClip({
          ingredientId: 'ingredient-1',
          libraryLinkStatus: 'linked',
          status: 'completed',
          videoUrl: 'https://cdn.example.com/video.mp4',
        })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getByText('In Library')).toBeInTheDocument();
    expect(screen.queryByText('Retry Library link')).not.toBeInTheDocument();
  });

  it('retries Library linking without treating the clip as a new render', async () => {
    render(
      <ClipperResultCard
        clip={makeClip({
          libraryLinkError: 'Library write failed',
          libraryLinkStatus: 'failed',
          status: 'completed',
          videoUrl: 'https://cdn.example.com/video.mp4',
        })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    fireEvent.click(screen.getByText('Retry Library link'));

    await waitFor(() =>
      expect(clipsService.retryLibraryLink).toHaveBeenCalledWith(
        'project-1',
        'clip-1',
      ),
    );
    expect(await screen.findByText('In Library')).toBeInTheDocument();
  });

  it('should show failed state message when clip failed', () => {
    render(
      <ClipperResultCard
        clip={makeClip({ status: 'failed' })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText(/Generation failed/)).toBeInTheDocument();
  });

  it('shows a review-required badge and localized fallback for degraded clips', () => {
    render(
      <ClipperResultCard
        clip={makeClip({ status: 'degraded' })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getAllByText('Review required')).toHaveLength(2);
    expect(
      screen.getByText('This clip did not pass media readiness checks.'),
    ).toBeInTheDocument();
  });

  it('says the clip has expired instead of offering a dead player and actions', () => {
    render(
      <ClipperResultCard
        clip={makeClip({
          ingredientId: 'library-clip',
          libraryLinkStatus: 'linked',
          status: 'completed',
          storageExpiredAt: '2026-12-27T00:00:00.000Z',
          videoUrl: 'https://cdn.example.com/video.mp4',
        })}
        clipsService={clipsService as never}
        projectId="project-1"
      />,
    );

    expect(screen.getByTestId('video-expired-library-clip')).toBeVisible();
    expect(screen.queryByTestId('video-player')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says the clip was deleted, and offers it again once restored', () => {
    const clip = makeClip({
      ingredientId: 'library-clip',
      libraryLinkStatus: 'linked',
      status: 'completed',
      videoUrl: 'https://cdn.example.com/video.mp4',
    });
    const card = (fields: Partial<ClipperResult>) => (
      <ClipperResultCard
        clip={{ ...clip, ...fields }}
        clipsService={clipsService as never}
        projectId="project-1"
      />
    );
    const { rerender } = render(card({ isDeletedFromLibrary: true }));

    expect(screen.getByText('Deleted from the Library')).toBeVisible();
    expect(screen.queryByText('In Library')).toBeNull();
    expect(screen.queryByText('Ready')).toBeNull();
    expect(screen.queryByTestId('video-player')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();

    rerender(card({}));
    expect(screen.queryByText('Deleted from the Library')).toBeNull();
    expect(screen.getByText('Ready')).toBeVisible();
    expect(screen.getByTestId('video-player')).toBeVisible();
    expect(screen.getAllByRole('button').length).toBeGreaterThan(0);
  });
});
