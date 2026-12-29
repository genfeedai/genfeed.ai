import '@testing-library/jest-dom/vitest';
import type { ClipperSourceContract } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ClipperSourcePreview from './ClipperSourcePreview';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('Clips source preview', () => {
  it('shows the source thumbnail and persisted transcript before loading a player', () => {
    const { container } = render(
      <ClipperSourcePreview
        name="Source title"
        sourceVideoUrl="https://youtu.be/dQw4w9WgXcQ"
        transcriptText="Actual transcript from this project."
      />,
    );
    expect(screen.getByRole('heading', { name: 'Source title' })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Source title' })).toHaveAttribute(
      'src',
      'https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    );
    expect(
      screen.getByText('Actual transcript from this project.'),
    ).toBeVisible();
    expect(container.querySelector('iframe')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /play source video/i }));
    expect(container.querySelector('iframe')).toHaveAttribute(
      'src',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    );
    expect(
      container.querySelector('iframe')?.getAttribute('src'),
    ).not.toContain('autoplay');
  });

  it('does not embed an arbitrary host or invent a transcript for a pending source', () => {
    const { container } = render(
      <ClipperSourcePreview sourceVideoUrl="https://attacker.test/youtube.com/watch?v=dQw4w9WgXcQ" />,
    );
    expect(container.querySelector('iframe')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /play source video/i }),
    ).toBeNull();
    expect(
      screen.getByText('The transcript will appear here after transcription.'),
    ).toBeVisible();
  });

  const storedSource: ClipperSourceContract = {
    artifact: {
      contentType: 'video/mp4',
      mediaUrl: 'https://cdn.example/source.mp4',
    },
    fingerprint: 'fingerprint',
    flow: 'review',
    ingredientId: 'library-source',
    kind: 'upload',
    maxRetries: 3,
    retryCount: 0,
    schemaVersion: 1,
    status: 'completed',
    updatedAt: '2026-12-27T00:00:00.000Z',
  };

  it('explains why a claimed source is missing instead of showing a player', () => {
    const { container } = render(
      <ClipperSourcePreview
        source={{
          ...storedSource,
          failure: {
            code: 'clipper_source_storage_full',
            message: 'Your upload storage is full.',
            retryable: false,
          },
        }}
      />,
    );
    expect(screen.getByText('Your upload storage is full.')).toBeVisible();
    expect(container.querySelector('video')).toBeNull();
  });

  it('says the source has expired once its file is gone', () => {
    const { container } = render(
      <ClipperSourcePreview
        source={{
          ...storedSource,
          storageExpiredAt: '2026-12-27T00:00:00.000Z',
        }}
      />,
    );
    expect(screen.getByTestId('video-expired-library-source')).toBeVisible();
    expect(container.querySelector('video')).toBeNull();
  });

  it('says the source was deleted, and plays it again once restored', () => {
    const { container, rerender } = render(
      <ClipperSourcePreview
        source={{ ...storedSource, isDeletedFromLibrary: true }}
      />,
    );
    expect(screen.getByText('Deleted from the Library')).toBeVisible();
    expect(container.querySelector('video')).toBeNull();

    rerender(<ClipperSourcePreview source={storedSource} />);
    expect(screen.queryByText('Deleted from the Library')).toBeNull();
    expect(container.querySelector('video')).not.toBeNull();
  });
});
