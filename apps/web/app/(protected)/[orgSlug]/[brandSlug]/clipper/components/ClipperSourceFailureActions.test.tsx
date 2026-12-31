import type { ClipperSourceContract } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ClipperApiService } from '../services/clipper-api.service';
import ClipperProgressView from './ClipperProgressView';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

function renderFailure(
  source: Partial<ClipperSourceContract>,
  values: {
    error?: string;
    isSubmitting?: boolean;
    mode?: 'avatar' | 'raw-cut';
    uploadProgress?: number;
  } = {},
) {
  const onUploadInstead = vi.fn();
  render(
    <ClipperProgressView
      clipsService={{} as ClipperApiService}
      error={values.error ?? null}
      isSubmitting={values.isSubmitting ?? false}
      onRetryFailedClips={vi.fn()}
      onRetrySource={vi.fn()}
      onUploadInstead={onUploadInstead}
      project={{
        clips: [],
        highlights: [],
        mode: values.mode ?? 'avatar',
        projectId: 'project-1',
        source: {
          fingerprint: 'sha256:source',
          flow: 'quick',
          kind: 'youtube',
          maxRetries: 3,
          retryCount: 0,
          schemaVersion: 1,
          status: 'failed',
          updatedAt: '2026-10-10T00:00:00Z',
          ...source,
        },
        status: 'failed',
      }}
      selectedCount={0}
      uploadProgress={values.uploadProgress ?? 0}
    />,
  );
  return onUploadInstead;
}

const refused = {
  failure: {
    code: 'clip_source_youtube_refused',
    message: 'stored text',
    retryable: false,
  },
};

describe('a source that failed', () => {
  it('says YouTube refused and takes the file right there', () => {
    const onUploadInstead = renderFailure(refused);

    expect(
      screen.getByText(
        'YouTube refused to let us download this video. Upload the video file instead.',
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Retry source processing' }),
    ).toBeNull();

    const input = screen.getByTestId('clipper-upload-instead');
    const opened = vi.spyOn(input, 'click');
    fireEvent.click(
      screen.getByRole('button', { name: 'Upload audio or video' }),
    );
    expect(opened).toHaveBeenCalledOnce();

    const file = new File(['clip'], 'talk.mp4', { type: 'video/mp4' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onUploadInstead).toHaveBeenCalledWith(file);
  });

  it('takes only a video for raw cuts, which need the picture', () => {
    renderFailure(refused, { mode: 'raw-cut' });

    expect(screen.getByRole('button', { name: 'Upload video' })).toBeEnabled();
    expect(screen.getByTestId('clipper-upload-instead')).toHaveAttribute(
      'accept',
      'video/*',
    );
  });

  it('takes audio too for avatar clips', () => {
    renderFailure(refused, { mode: 'avatar' });

    expect(screen.getByTestId('clipper-upload-instead')).toHaveAttribute(
      'accept',
      'audio/*,video/*',
    );
  });

  it('offers both ways on when a download may work next time', () => {
    renderFailure({
      failure: {
        code: 'clip_source_youtube_download_failed',
        message: 'stored text',
        retryable: true,
      },
    });

    expect(
      screen.getByRole('button', { name: 'Upload audio or video' }),
    ).toBeEnabled();
    expect(
      screen.getByRole('button', { name: 'Retry source processing' }),
    ).toBeEnabled();
  });

  it('does not ask for the file of a video that is too long', () => {
    renderFailure({
      failure: {
        code: 'clip_source_too_long',
        message: 'Clip sources may be up to 6 hours long.',
        retryable: false,
      },
    });

    expect(
      screen.getByText('Clip sources may be up to 6 hours long.'),
    ).toBeVisible();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('does not ask for the file of a video in which nobody speaks', () => {
    renderFailure({
      failure: {
        code: 'clip_source_no_speech',
        message:
          'We found no speech in this video. Use one where someone talks.',
        retryable: false,
      },
    });

    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('shows how far the upload is, and why it stopped', () => {
    renderFailure(refused, {
      error: 'Source upload failed',
      isSubmitting: true,
      uploadProgress: 40,
    });

    expect(screen.getByText('Uploading source… 40%')).toBeVisible();
    expect(screen.getByText('Source upload failed')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Upload audio or video' }),
    ).toBeDisabled();
  });
});
