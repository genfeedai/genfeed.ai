import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DownloadNode } from './OutputNode';

const { videoPlayerMock } = vi.hoisted(() => ({ videoPlayerMock: vi.fn() }));

vi.mock('@ui/display/video-player/VideoPlayer', () => ({
  default: (props: { src: string; ariaLabel: string }) => {
    videoPlayerMock(props);
    return (
      <div
        aria-label={props.ariaLabel}
        data-src={props.src}
        data-testid="shared-video-player"
        role="group"
      />
    );
  },
}));

// Mock ReactFlow
vi.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
}));

// Mock BaseNode - render headerActions if passed
vi.mock('../BaseNode', () => ({
  BaseNode: ({
    children,
    headerActions,
  }: {
    children: React.ReactNode;
    headerActions?: React.ReactNode;
  }) => (
    <div data-testid="base-node">
      {headerActions && <div data-testid="header-actions">{headerActions}</div>}
      {children}
    </div>
  ),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    ({ failed: 'The download failed.', openFile: 'Open the file' })[key] ?? key,
}));

vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    <span aria-label={alt} data-src={src} data-testid="next-image" role="img" />
  ),
}));

vi.mock('@genfeedai/ui/primitives/button', () => ({
  Button: ({
    children,
    onClick,
    className,
    disabled,
  }: {
    children: React.ReactNode;
    onClick: () => void;
    className?: string;
    disabled?: boolean;
  }) => (
    <button
      onClick={onClick}
      className={className}
      disabled={disabled}
      data-testid="download-button"
    >
      {children}
    </button>
  ),
}));

vi.mock('../../stores/workflow', () => ({
  useWorkflowStore: (selector: (state: unknown) => unknown) => {
    const state = { edges: [], updateNodeData: vi.fn() };
    return selector(state);
  },
}));

vi.mock('../../stores/execution', () => ({
  useExecutionStore: (selector: (state: unknown) => unknown) => {
    const state = { isRunning: false };
    return selector(state);
  },
}));

// Mock Input component
vi.mock('@genfeedai/ui/primitives/input', () => ({
  Input: (props: Record<string, unknown>) => <input {...props} />,
}));

describe('DownloadNode', () => {
  const defaultProps = {
    data: {
      inputImage: null,
      inputType: null,
      inputVideo: null,
      label: 'Output',
      outputName: '',
      status: 'idle',
    },
    deletable: true,
    draggable: true,
    dragging: false,
    dragHandle: '',
    id: 'output-1',
    isConnectable: true,
    parentId: undefined,
    positionAbsoluteX: 0,
    positionAbsoluteY: 0,
    selectable: true,
    selected: false,
    type: 'output',
    zIndex: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('empty state (not connected)', () => {
    it('should show connect prompt when no input and not connected', () => {
      render(<DownloadNode {...defaultProps} />);

      expect(screen.getByText('Connect image or video')).toBeInTheDocument();
    });

    it('should not show download button when no media', () => {
      render(<DownloadNode {...defaultProps} />);

      expect(screen.queryByTestId('download-button')).not.toBeInTheDocument();
    });
  });

  describe('with image input', () => {
    const imageProps = {
      ...defaultProps,
      data: {
        ...defaultProps.data,
        inputImage: 'https://example.com/image.png',
        inputType: 'image' as const,
      },
    };

    it('should display image when inputImage is provided', () => {
      render(<DownloadNode {...imageProps} />);

      expect(screen.getByTestId('next-image')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Output' })).toBeInTheDocument();
    });

    it('should show download button', () => {
      render(<DownloadNode {...imageProps} />);

      expect(screen.getByText('Download')).toBeInTheDocument();
      expect(screen.getByTestId('download-button')).toBeInTheDocument();
    });

    it('should show filename input with extension', () => {
      render(<DownloadNode {...imageProps} />);

      expect(screen.getByText('.png')).toBeInTheDocument();
    });

    it('offers the file as a link when the download fails', async () => {
      vi.stubGlobal('fetch', () => Promise.reject(new Error('blocked')));
      const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
      render(<DownloadNode {...imageProps} />);

      fireEvent.click(screen.getByTestId('download-button'));

      expect(
        await screen.findByRole('link', { name: 'Open the file' }),
      ).toHaveAttribute('href', 'https://example.com/image.png');
      expect(openWindow).not.toHaveBeenCalled();
      openWindow.mockRestore();
      vi.unstubAllGlobals();
    });
  });

  describe('with video input', () => {
    const videoProps = {
      ...defaultProps,
      data: {
        ...defaultProps.data,
        inputType: 'video' as const,
        inputVideo: 'https://example.com/video.mp4',
      },
    };

    it('should display video when inputVideo is provided', () => {
      render(<DownloadNode {...videoProps} />);

      const video = screen.getByTestId('shared-video-player');
      expect(video).toBeInTheDocument();
      expect(video.getAttribute('data-src')).toBe(
        'https://example.com/video.mp4',
      );
    });

    it('should preserve silent looping autoplay through shared player configuration', () => {
      render(<DownloadNode {...videoProps} />);

      expect(videoPlayerMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({
            autoPlay: true,
            controls: false,
            loop: true,
            muted: true,
            playsInline: true,
          }),
        }),
      );
    });

    it('should show download button for video', () => {
      render(<DownloadNode {...videoProps} />);

      expect(screen.getByText('Download')).toBeInTheDocument();
    });

    it('should show mp4 extension for video', () => {
      render(<DownloadNode {...videoProps} />);

      expect(screen.getByText('.mp4')).toBeInTheDocument();
    });
  });

  describe('processing state', () => {
    it('should show processing overlay on image when status is processing', () => {
      render(
        <DownloadNode
          {...defaultProps}
          data={{
            ...defaultProps.data,
            inputImage: 'https://example.com/image.png',
            inputType: 'image',
            status: 'processing',
          }}
        />,
      );

      expect(screen.getByText('Processing…')).toBeInTheDocument();
    });

    it('should show processing overlay on video when status is processing', () => {
      render(
        <DownloadNode
          {...defaultProps}
          data={{
            ...defaultProps.data,
            inputType: 'video',
            inputVideo: 'https://example.com/video.mp4',
            status: 'processing',
          }}
        />,
      );

      expect(screen.getByText('Processing…')).toBeInTheDocument();
    });
  });

  describe('filename input', () => {
    it('should display default output name in input', () => {
      render(
        <DownloadNode
          {...defaultProps}
          data={{
            ...defaultProps.data,
            inputImage: 'https://example.com/image.png',
            inputType: 'image',
            outputName: 'my-image',
          }}
        />,
      );

      const input = screen.getByDisplayValue('my-image');
      expect(input).toBeInTheDocument();
    });

    it('should fall back to "output" when outputName is empty', () => {
      render(
        <DownloadNode
          {...defaultProps}
          data={{
            ...defaultProps.data,
            inputImage: 'https://example.com/image.png',
            inputType: 'image',
            outputName: '',
          }}
        />,
      );

      const input = screen.getByDisplayValue('output');
      expect(input).toBeInTheDocument();
    });
  });
});
