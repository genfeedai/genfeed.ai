import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import YoutubeClipperContent from './youtube-clipper-content';

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  create: vi.fn(),
  preview: vi.fn(),
  read: vi.fn(),
  uploads: [] as string[],
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apps: { app: 'https://app.genfeed.ai' } },
}));

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({
      createPublicYoutubeClipper: mocks.create,
      getPublicYoutubeClipper: mocks.read,
      requestPublicYoutubeClipperPreview: mocks.preview,
    }),
  },
}));

vi.mock('../../../../src/analytics/posthog-client', () => ({
  captureWebsiteAnalyticsEvent: mocks.capture,
}));

vi.mock('../../../../src/tools/upload-tool-video', () => ({
  uploadToolVideo: async (file: File) => {
    mocks.uploads.push(file.name);
    return `token-for-${file.name}`;
  },
}));

const readySession = {
  expiresAt: '2026-08-26T12:00:00.000Z',
  id: 'session-1',
  preview: { status: 'available' },
  previewToken: 'a'.repeat(43),
  progress: 100,
  recommendations: [
    {
      clipType: 'educational',
      endTime: 42,
      id: 'moment-1',
      score: 82,
      startTime: 12,
      summary: 'A useful, self-contained moment.',
      tags: ['creator'],
      title: 'The strongest moment',
    },
  ],
  status: 'ready',
  transcript: [{ end: 5, start: 0, text: 'Transcript content' }],
} as const;

function chooseVideo(name = 'talk.mp4', type = 'video/mp4'): void {
  fireEvent.change(screen.getByLabelText('Your video'), {
    target: { files: [new File(['video'], name, { type })] },
  });
}

describe('YoutubeClipperContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.uploads.length = 0;
    vi.stubGlobal('crypto', { randomUUID: () => 'request-key-1' });
    mocks.create.mockResolvedValue(readySession);
    mocks.preview.mockResolvedValue({
      ...readySession,
      preview: {
        recommendationId: 'moment-1',
        status: 'ready',
        url: 'https://cdn.example/preview.mp4',
      },
    });
  });

  it('delivers a useful result before signup and hands off only the token', async () => {
    render(<YoutubeClipperContent />);
    chooseVideo();
    fireEvent.click(screen.getByRole('button', { name: 'Analyze video' }));

    expect(await screen.findByText('The strongest moment')).toBeInTheDocument();
    expect(screen.getByText('Transcript content')).toBeInTheDocument();
    expect(mocks.create).toHaveBeenCalledWith(
      'token-for-talk.mp4',
      'request-key-1',
    );

    const signup = screen.getByRole('link', {
      name: 'Create workspace and continue',
    });
    expect(signup.getAttribute('href')).toContain(
      `clipToolToken=${readySession.previewToken}`,
    );
    expect(signup.getAttribute('href')).not.toContain('talk.mp4');
    expect(signup).toHaveAttribute('data-ph-no-capture');
    expect(mocks.capture).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ uploadToken: expect.anything() }),
    );
  });

  it('enforces one preview choice in the client after the server reserves it', async () => {
    render(<YoutubeClipperContent />);
    chooseVideo();
    fireEvent.click(screen.getByRole('button', { name: 'Analyze video' }));
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Generate free preview for The strongest moment',
      }),
    );

    await waitFor(() => {
      expect(mocks.preview).toHaveBeenCalledWith(
        readySession.previewToken,
        'moment-1',
      );
    });
    expect(
      screen.getByRole('button', { name: 'Play video' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Your free preview')).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Generate free preview for The strongest moment',
      }),
    ).toBeDisabled();
  });

  it('keeps auth handoff closed until an in-flight preview can be saved', async () => {
    mocks.preview.mockResolvedValueOnce({
      ...readySession,
      preview: { recommendationId: 'moment-1', status: 'generating' },
    });
    render(<YoutubeClipperContent />);
    chooseVideo();
    fireEvent.click(screen.getByRole('button', { name: 'Analyze video' }));
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Generate free preview for The strongest moment',
      }),
    );

    expect(
      await screen.findByText(/Finish rendering this preview/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Create workspace and continue' }),
    ).not.toBeInTheDocument();
  });

  it('refuses a file that is not a video without uploading it', () => {
    render(<YoutubeClipperContent />);
    chooseVideo('notes.pdf', 'application/pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Analyze video' }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Choose an MP4, MOV or WebM video.',
    );
    expect(mocks.uploads).toEqual([]);
  });

  it('offers no field for a pasted link', () => {
    render(<YoutubeClipperContent />);

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
