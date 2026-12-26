import type { VideoUpscaleModelOption } from '@genfeedai/hooks/ui/ingredient/use-enhance-upscale/use-enhance-upscale';
import { render, screen } from '@testing-library/react';
import VideoUpscaleConfirmControls from '@ui/modals/ingredients/VideoUpscaleConfirmControls';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const modelChoice = vi.hoisted(() => ({ isChoosing: false }));
vi.mock(
  '@genfeedai/contexts/user/use-is-choosing-models/use-is-choosing-models',
  () => ({ useIsChoosingModels: () => modelChoice.isChoosing }),
);

vi.mock('@ui/modals/ingredients/use-video-upscale-quote', () => ({
  useVideoUpscaleQuote: () => ({ credits: null, isFailed: false }),
}));

const modelOptions: VideoUpscaleModelOption[] = [
  {
    cost: 40,
    fps: [24, 30],
    key: 'fixture-upscaler',
    label: 'Fixture upscaler',
    resolutions: ['1080p', '4k'],
  },
];

describe('VideoUpscaleConfirmControls', () => {
  beforeEach(() => {
    modelChoice.isChoosing = false;
  });

  it('asks only for a resolution and still reports the full choice', () => {
    const onChange = vi.fn();
    render(
      <VideoUpscaleConfirmControls
        modelOptions={modelOptions}
        videoId="video-1"
        onChange={onChange}
      />,
    );

    expect(screen.getByText('targetResolutionLabel')).toBeInTheDocument();
    expect(screen.queryByText('upscaleModelLabel')).not.toBeInTheDocument();
    expect(screen.queryByText('targetFrameRateLabel')).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({
      cost: 40,
      model: 'fixture-upscaler',
      targetFps: 30,
      targetResolution: '1080p',
    });
  });

  it('shows the maker logo beside the chosen upscale model', () => {
    modelChoice.isChoosing = true;
    render(
      <VideoUpscaleConfirmControls
        modelOptions={[
          {
            ...modelOptions[0],
            key: 'topazlabs/video-upscale',
            label: 'Topaz',
          },
        ]}
        videoId="video-1"
        onChange={vi.fn()}
      />,
    );

    const [model] = screen.getAllByRole('combobox');
    expect(model).toHaveTextContent('Topaz');
    // The logo and the chevron.
    expect(model.querySelectorAll('svg')).toHaveLength(2);
  });

  it('offers the model and frame rate to a person who picks models', () => {
    modelChoice.isChoosing = true;
    render(
      <VideoUpscaleConfirmControls
        modelOptions={modelOptions}
        videoId="video-1"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText('upscaleModelLabel')).toBeInTheDocument();
    expect(screen.getByText('targetFrameRateLabel')).toBeInTheDocument();
  });
});
