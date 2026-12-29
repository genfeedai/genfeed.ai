import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import ClipperInputForm from './ClipperInputForm';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

// Radix Select needs pointer APIs jsdom lacks; a context stub keeps these
// specs on the form's own wiring (options, value, onChange).
vi.mock('@ui/primitives/select', async () => {
  const { createContext, useContext } = await import('react');
  const SelectContext = createContext<{
    onValueChange: (value: string) => void;
    value: string;
  }>({ onValueChange: () => undefined, value: '' });
  return {
    Select: ({
      children,
      onValueChange,
      value,
    }: {
      children: ReactNode;
      onValueChange: (value: string) => void;
      value: string;
    }) => (
      <SelectContext.Provider value={{ onValueChange, value }}>
        {children}
      </SelectContext.Provider>
    ),
    SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
    SelectItem: ({
      children,
      value,
    }: {
      children: ReactNode;
      value: string;
    }) => {
      const context = useContext(SelectContext);
      return (
        <div
          aria-selected={context.value === value}
          onClick={() => context.onValueChange(value)}
          onKeyDown={() => undefined}
          role="option"
          tabIndex={-1}
        >
          {children}
        </div>
      );
    },
    SelectTrigger: ({
      'aria-label': ariaLabel,
      children,
    }: {
      'aria-label'?: string;
      children: ReactNode;
    }) => (
      <div
        aria-expanded={false}
        aria-label={ariaLabel}
        role="combobox"
        tabIndex={0}
      >
        {children}
      </div>
    ),
    SelectValue: () => null,
  };
});

function renderForm(
  overrides: Partial<ComponentProps<typeof ClipperInputForm>> = {},
) {
  const props = {
    draftSaveState: 'idle' as const,
    error: null,
    generationMode: 'avatar' as const,
    isSubmitting: false,
    maxClips: 10,
    minViralityScore: 50,
    onAnalyze: vi.fn(),
    onModeChange: vi.fn(),
    onSetMaxClips: vi.fn(),
    onSetMinViralityScore: vi.fn(),
    onSetSourceFile: vi.fn(),
    onSetSourceKind: vi.fn(),
    onSetYoutubeUrl: vi.fn(),
    onStartQuick: vi.fn(),
    quickStartHint: 'Uses saved brand avatar and voice defaults.',
    sourceFile: null,
    sourceKind: 'youtube' as const,
    uploadProgress: 0,
    youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ...overrides,
  };

  return {
    props,
    ...render(<ClipperInputForm {...props} />),
  };
}

describe('ClipperInputForm', () => {
  it('imports and transcribes from one explicit source-only action with a credit notice', () => {
    const { props } = renderForm({ sourceOnly: true });
    expect(
      screen.queryByRole('button', { name: /start clip factory/i }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /AI Avatar/i })).toBeNull();
    expect(screen.queryByLabelText('Max clips')).toBeNull();
    expect(
      screen.getByText(
        'Uses credits to transcribe and find highlights. No avatar videos are generated.',
      ),
    ).toBeVisible();
    expect(props.onAnalyze).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: /import & transcribe/i }),
    );
    expect(props.onAnalyze).toHaveBeenCalledOnce();
    expect(props.onStartQuick).not.toHaveBeenCalled();
  });

  it('requires a source and prevents another import while submitting', () => {
    const { rerender, props } = renderForm({
      sourceOnly: true,
      youtubeUrl: '',
    });
    expect(
      screen.getByRole('button', { name: /import & transcribe/i }),
    ).toBeDisabled();
    rerender(
      <ClipperInputForm
        {...props}
        youtubeUrl="https://youtu.be/dQw4w9WgXcQ"
        isSubmitting
      />,
    );
    expect(
      screen.getByRole('button', { name: /importing source/i }),
    ).toBeDisabled();
  });

  it('starts the one-click clip factory from the primary action', () => {
    const { props } = renderForm();

    expect(screen.queryByText('AI Clip Factory')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /start clip factory/i }),
    );

    expect(props.onStartQuick).toHaveBeenCalledTimes(1);
    expect(props.onAnalyze).not.toHaveBeenCalled();
  });

  it('keeps the highlight review path available as a secondary action', () => {
    const { props } = renderForm();

    const reviewFirst = screen.getByRole('button', {
      name: /review highlights first/i,
    });
    expect(reviewFirst).toHaveClass('normal-case');
    fireEvent.click(reviewFirst);

    expect(props.onAnalyze).toHaveBeenCalledTimes(1);
    expect(props.onStartQuick).not.toHaveBeenCalled();
  });

  it('says a YouTube link needs a connected channel, and only for a link', () => {
    const { props, rerender } = renderForm();
    const hint = /only videos from a youtube channel you connected/i;
    expect(screen.getByText(hint)).toBeVisible();
    rerender(<ClipperInputForm {...props} sourceKind="upload" />);
    expect(screen.queryByText(hint)).toBeNull();
  });

  it('shows the saved-defaults readiness hint', () => {
    renderForm({
      quickStartHint:
        'No saved HeyGen defaults. Review highlights first to enter IDs manually.',
    });

    expect(
      screen.getByText(
        'No saved HeyGen defaults. Review highlights first to enter IDs manually.',
      ),
    ).toBeInTheDocument();
  });

  it('lets the user select raw-cut before starting a project', () => {
    const { props } = renderForm();

    fireEvent.click(screen.getByRole('option', { name: /raw cut/i }));

    expect(props.onModeChange).toHaveBeenCalledWith('raw-cut');
  });

  it('switches to a long-form upload and accepts an audio file', () => {
    const { props } = renderForm();
    fireEvent.click(
      screen.getByRole('radio', { name: /upload audio or video/i }),
    );
    expect(props.onSetSourceKind).toHaveBeenCalledWith('upload');

    const file = new File(['audio'], 'podcast.mp3', { type: 'audio/mpeg' });
    const { props: uploadProps } = renderForm({
      sourceKind: 'upload',
      youtubeUrl: '',
    });
    fireEvent.change(screen.getByLabelText('Audio or video file'), {
      target: { files: [file] },
    });
    expect(uploadProps.onSetSourceFile).toHaveBeenCalledWith(file);
  });

  it('asks for the restored upload file again by name', () => {
    renderForm({
      draftFilename: 'podcast.mp4',
      sourceKind: 'upload',
      youtubeUrl: '',
    });

    expect(
      screen.getByText(
        'Choose podcast.mp4 again to continue. Drafts keep the filename, not the file.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /start clip factory/i }),
    ).toBeDisabled();
  });

  it('keeps the draft state silent unless saving failed', () => {
    const { rerender, props } = renderForm({ draftSaveState: 'saving' });
    expect(screen.queryByText('Saving draft…')).not.toBeInTheDocument();

    rerender(<ClipperInputForm {...props} draftSaveState="saved" />);
    expect(screen.queryByText('Draft saved')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('clipper-draft-save-state'),
    ).not.toBeInTheDocument();

    rerender(<ClipperInputForm {...props} draftSaveState="error" />);
    expect(screen.getByTestId('clipper-draft-save-state')).toHaveTextContent(
      'Draft not saved. Your changes are still on this page.',
    );
  });

  it('stays quiet about drafts before the first autosave', () => {
    renderForm();

    expect(
      screen.queryByTestId('clipper-draft-save-state'),
    ).not.toBeInTheDocument();
  });

  it('renders the source, hint, errors and actions inside the one shared prompt bar', () => {
    const { container } = renderForm({
      draftSaveState: 'error',
      error: 'Upload failed',
      quickStartHint: 'Uses saved brand avatar and voice defaults.',
    });
    const bar = screen.getByTestId('clipper-prompt-bar');

    expect(bar).toHaveAttribute('data-prompt-bar-composer');
    expect(within(bar).getByLabelText('YouTube URL')).toBeInTheDocument();
    expect(
      within(bar).getByText('Uses saved brand avatar and voice defaults.'),
    ).toBeInTheDocument();
    expect(within(bar).getByRole('alert')).toHaveTextContent('Upload failed');
    expect(
      within(bar).getByTestId('clipper-draft-save-state'),
    ).toBeInTheDocument();
    expect(
      within(bar).getByRole('button', { name: /start clip factory/i }),
    ).toBeInTheDocument();
    expect(
      within(bar).getByRole('button', { name: /review highlights first/i }),
    ).toBeInTheDocument();
    // No text floats outside the bar.
    expect(container.textContent).toBe(bar.textContent);
  });

  it('starts from the keyboard when the YouTube field is submitted', () => {
    const { props } = renderForm();

    fireEvent.keyDown(screen.getByLabelText('YouTube URL'), { key: 'Enter' });

    expect(props.onStartQuick).toHaveBeenCalledTimes(1);
  });

  it('does not submit from the keyboard without a source', () => {
    const { props } = renderForm({ youtubeUrl: '' });

    fireEvent.keyDown(screen.getByLabelText('YouTube URL'), { key: 'Enter' });

    expect(props.onStartQuick).not.toHaveBeenCalled();
  });

  it('opens max clips and virality from the toolbar settings', () => {
    const { props } = renderForm();
    expect(screen.queryByLabelText(/max clips/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clip settings' }));
    fireEvent.change(screen.getByLabelText(/max clips/i), {
      target: { value: '12' },
    });

    expect(props.onSetMaxClips).toHaveBeenCalledWith(12);
    expect(screen.getByLabelText(/min virality score/i)).toBeInTheDocument();
  });
});
