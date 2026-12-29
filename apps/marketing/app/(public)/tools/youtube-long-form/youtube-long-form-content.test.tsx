import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import YoutubeLongFormContent from './youtube-long-form-content';

type TransformRequest = {
  channel: 'authenticated' | 'public';
  outputType: string;
  uploadToken: string;
};

// Fake backends: which files were uploaded, and which entry each transform
// request reached.
const backend = vi.hoisted(() => ({
  isSignedIn: false,
  requests: [] as TransformRequest[],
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

// The session is read on submit; a token means a signed-in visitor.
vi.mock('@genfeedai/auth-client', () => ({
  getSignedInBetterAuthToken: async () => (backend.isSignedIn ? 'jwt' : null),
}));

vi.mock('@services/content/youtube-long-form.service', () => ({
  YoutubeLongFormService: {
    getInstance: () => ({
      create: async (uploadToken: string, outputType: string) => {
        backend.requests.push({
          channel: 'authenticated',
          outputType,
          uploadToken,
        });
        return {
          ...baseResult,
          contentId: 'article-1',
          id: 'article-1',
        };
      },
    }),
  },
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: { app: 'https://app.genfeed.ai' },
  },
}));

vi.mock('../../../../src/api/load-public-service', () => ({
  loadPublicService: async () => ({
    createPublicYoutubeLongForm: async (
      uploadToken: string,
      outputType: string,
    ) => {
      backend.requests.push({ channel: 'public', outputType, uploadToken });
      return baseResult;
    },
  }),
}));

vi.mock('../../../../src/analytics/posthog-client', () => ({
  captureWebsiteAnalyticsEvent: () => undefined,
}));

vi.mock('../../../../src/tools/upload-tool-video', () => ({
  uploadToolVideo: async (file: File) => {
    backend.uploads.push(file.name);
    return `token-for-${file.name}`;
  },
}));

const baseResult = {
  content: 'Long-form body',
  executionId: 'execution-1',
  id: 'execution-1',
  outputType: 'article',
  summary: 'Summary',
  title: 'Title',
} as const;

function submit(): void {
  fireEvent.change(screen.getByLabelText('Your video'), {
    target: { files: [new File(['video'], 'talk.mp4', { type: 'video/mp4' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Transform video' }));
}

describe('YoutubeLongFormContent', () => {
  beforeEach(() => {
    backend.isSignedIn = false;
    backend.requests = [];
    backend.uploads = [];
  });

  it('keeps the free preview on the public workflow entry', async () => {
    render(<YoutubeLongFormContent />);
    submit();

    expect(await screen.findByText('Long-form body')).toBeInTheDocument();
    expect(backend.requests).toEqual([
      {
        channel: 'public',
        outputType: 'article',
        uploadToken: 'token-for-talk.mp4',
      },
    ]);
    expect(
      screen.getByRole('link', { name: 'Sign in to save future results' }),
    ).toHaveAttribute('href', 'https://app.genfeed.ai/login');
  });

  it('saves a signed-in run to the workspace', async () => {
    backend.isSignedIn = true;
    render(<YoutubeLongFormContent />);
    submit();

    expect(await screen.findByText('Long-form body')).toBeInTheDocument();
    expect(backend.requests).toEqual([
      {
        channel: 'authenticated',
        outputType: 'article',
        uploadToken: 'token-for-talk.mp4',
      },
    ]);
    expect(
      screen.queryByRole('link', { name: 'Sign in to save future results' }),
    ).not.toBeInTheDocument();
  });

  it('writes a second format from the same upload', async () => {
    render(<YoutubeLongFormContent />);
    submit();
    await screen.findByText('Long-form body');

    fireEvent.click(screen.getByRole('radio', { name: /Newsletter/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Transform video' }));

    await waitFor(() => {
      expect(backend.requests.map((request) => request.outputType)).toEqual([
        'article',
        'newsletter',
      ]);
    });
    expect(backend.uploads).toEqual(['talk.mp4']);
  });
});
