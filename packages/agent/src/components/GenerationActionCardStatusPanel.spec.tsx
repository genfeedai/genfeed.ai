import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { GenerationActionCardStatusPanel } from './GenerationActionCardStatusPanel';

vi.mock('@genfeedai/agent/components/AgentMediaArtifactPreview', () => ({
  AgentMediaArtifactPreview: () => <div>Result preview</div>,
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    ({ copyError: 'Copy error', errorCopied: 'Error copied', retry: 'Retry' })[
      key
    ] ?? key,
}));
vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: { getInstance: () => ({ copyToClipboard: vi.fn() }) },
}));

function renderPanel(
  overrides: Partial<
    ComponentProps<typeof GenerationActionCardStatusPanel>
  > = {},
) {
  const onRetry = vi.fn();
  const onOpenInStudio = vi.fn();
  render(
    <GenerationActionCardStatusPanel
      error="status code 503"
      generationType="image"
      isImage
      onOpenInStudio={onOpenInStudio}
      onRegenerateProp={undefined}
      onRetry={onRetry}
      qualityFeedback={undefined}
      qualityScore={undefined}
      resultId="asset-1"
      resultUrl="https://example.com/result.png"
      status="error"
      {...overrides}
    />,
  );
  return { onOpenInStudio, onRetry };
}

describe('generation result recovery and navigation', () => {
  it('retries a transient failure using the supplied operation', () => {
    const { onRetry } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it.each([
    { error: 'Provider authentication failed' },
    { isPilotCeilingReached: true },
  ])('withholds retry for restricted failures: %j', (overrides) => {
    renderPanel(overrides);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('distinguishes editing the result from reusing generation settings', () => {
    const { onOpenInStudio, onRetry } = renderPanel({ status: 'done' });
    // No Studio route consumes an image id, so an image result offers reuse
    // and library navigation without a dead-end edit link.
    expect(screen.queryByRole('link', { name: 'editResult' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'reuseSettings' }));
    expect(onOpenInStudio).toHaveBeenCalledOnce();
    expect(onRetry).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'viewInLibrary' })).toHaveAttribute(
      'href',
      expect.stringContaining('asset-1'),
    );
  });

  it('preserves video editing context', () => {
    renderPanel({ generationType: 'video', isImage: false, status: 'done' });
    expect(screen.getByRole('link', { name: 'editResult' })).toHaveAttribute(
      'href',
      '/acme/brand/editor?video=asset-1',
    );
  });
});

describe('making a finished draft in HD', () => {
  const hdOffer = {
    duration: 8,
    estimatedCredits: 40,
    modelKey: 'sharp-model',
    outputs: 1,
    resolution: '',
  };

  it.each([
    ['image', 'makeHd'],
    ['video', 'makeHdVideo'],
  ])('offers it under a %s result', (generationType, name) => {
    const onMakeHd = vi.fn();
    const { onRetry } = renderPanel({
      generationType,
      hdOffer,
      isImage: generationType === 'image',
      onMakeHd,
      status: 'done',
    });
    fireEvent.click(screen.getByRole('button', { name }));
    expect(onMakeHd).toHaveBeenCalledOnce();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('offers it alone when the result is in the conversation', () => {
    renderPanel({ hdOffer, resultUrl: null, status: 'done' });
    expect(screen.getAllByRole('button')).toEqual([
      screen.getByRole('button', { name: 'makeHd' }),
    ]);
  });

  it.each(['generating', 'error'] as const)(
    'offers nothing while the card is %s',
    (status) => {
      renderPanel({ hdOffer, status });
      expect(screen.queryByRole('button', { name: 'makeHd' })).toBeNull();
    },
  );
});

describe('generation in progress', () => {
  it('holds the media shape with an estimated percentage', () => {
    renderPanel({
      aspectRatio: '9:16',
      estimatedDurationMs: 90_000,
      generationType: 'video',
      startedAt: Date.now(),
      status: 'generating',
    });
    const progress = screen.getByRole('progressbar');
    expect(progress).toHaveAttribute('aria-valuenow', '0');
    expect(
      progress.closest('[data-slot="generation-placeholder"]'),
    ).toHaveStyle({ aspectRatio: '9 / 16' });
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});
