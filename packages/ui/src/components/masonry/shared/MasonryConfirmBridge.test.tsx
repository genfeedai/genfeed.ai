import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { VideoUpscaleModelOption } from '@genfeedai/hooks/ui/ingredient/use-enhance-upscale/use-enhance-upscale';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MasonryConfirmBridge from '@ui/masonry/shared/MasonryConfirmBridge';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values?.cost !== undefined ? `${key}:${values.cost}` : key,
}));

const access = vi.hoisted(() => ({ creditsBalance: 10_000 }));
vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({ useAccessState: () => ({ accessState: access }) }),
);

vi.mock('@ui/modals/ingredients/VideoUpscaleConfirmControls', () => ({
  default: () => <div data-testid="upscale-controls" />,
  getDefaultVideoUpscaleSelection: (options: VideoUpscaleModelOption[]) =>
    options[0]
      ? {
          cost: options[0].key === 'pending' ? null : options[0].cost,
          model: options[0].key,
          targetFps: 30,
          targetResolution: '1080p',
        }
      : undefined,
}));

vi.mock('@ui/modals/ingredients/VideoExtendConfirmControls', () => ({
  default: () => <div data-testid="extend-controls" />,
  getDefaultVideoExtendSelection: () => ({
    cost: 40,
    duration: 5,
    model: 'extend-model',
    prompt: '',
  }),
}));

const modelOptions: VideoUpscaleModelOption[] = [
  {
    cost: 100,
    fps: [30],
    key: 'topaz',
    label: 'Topaz',
    resolutions: ['1080p'],
  },
];

const sourceVideo = { id: 'video-1' } as IIngredient;

describe('MasonryConfirmBridge', () => {
  beforeEach(() => {
    access.creditsBalance = 10_000;
  });

  const defaultProps = {
    clearUpscaleConfirm: vi.fn(),
    executeUpscale: vi.fn().mockResolvedValue(undefined),
    upscaleConfirmData: null,
  };

  it('renders nothing while no video action is pending', () => {
    render(<MasonryConfirmBridge {...defaultProps} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('starts an ordinary upscale from a plain action, with no price on it', async () => {
    const executeUpscale = vi.fn().mockResolvedValue(undefined);
    const clearUpscaleConfirm = vi.fn();
    render(
      <MasonryConfirmBridge
        clearUpscaleConfirm={clearUpscaleConfirm}
        executeUpscale={executeUpscale}
        upscaleConfirmData={{
          cost: 100,
          ingredient: null,
          modelKey: 'topaz',
          videoModelOptions: modelOptions,
        }}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'dialogLabel' })).toBeVisible();
    expect(screen.getByTestId('upscale-controls')).toBeInTheDocument();
    expect(screen.queryByTestId('extend-controls')).not.toBeInTheDocument();
    expect(screen.queryByText(/large|notEnough/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'confirmAction' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'confirmAction' }));

    await waitFor(() =>
      expect(executeUpscale).toHaveBeenCalledWith({
        cost: 100,
        model: 'topaz',
        targetFps: 30,
        targetResolution: '1080p',
      }),
    );
    expect(clearUpscaleConfirm).toHaveBeenCalledTimes(1);
  });

  it('warns before an upscale that takes a large share of what is left', () => {
    access.creditsBalance = 200;
    const pending = {
      cost: 100,
      ingredient: null,
      modelKey: 'topaz',
      videoModelOptions: modelOptions,
    };
    const { rerender } = render(
      <MasonryConfirmBridge {...defaultProps} upscaleConfirmData={pending} />,
    );
    expect(screen.getByText('large')).toBeVisible();

    access.creditsBalance = 50;
    rerender(
      <MasonryConfirmBridge
        {...defaultProps}
        upscaleConfirmData={{ ...pending }}
      />,
    );
    expect(screen.getByText('notEnough')).toBeVisible();
  });

  it('holds the upscale action back until the price is quoted', () => {
    const executeUpscale = vi.fn();
    render(
      <MasonryConfirmBridge
        clearUpscaleConfirm={vi.fn()}
        executeUpscale={executeUpscale}
        upscaleConfirmData={{
          cost: 0,
          ingredient: sourceVideo,
          modelKey: 'pending',
          videoModelOptions: [{ ...modelOptions[0], key: 'pending' }],
        }}
      />,
    );

    const action = screen.getByRole('button', { name: 'confirmAction' });
    expect(action).toBeDisabled();

    fireEvent.click(action);

    expect(executeUpscale).not.toHaveBeenCalled();
  });

  it('opens the extend pickers when only an extension is pending', async () => {
    const executeExtend = vi.fn().mockResolvedValue(undefined);
    const clearExtendConfirm = vi.fn();
    render(
      <MasonryConfirmBridge
        {...defaultProps}
        clearExtendConfirm={clearExtendConfirm}
        executeExtend={executeExtend}
        extendConfirmData={{ ingredient: sourceVideo, modelOptions: [] }}
      />,
    );

    expect(screen.getByTestId('extend-controls')).toBeInTheDocument();
    expect(screen.queryByTestId('upscale-controls')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'confirmAction' }));

    await waitFor(() =>
      expect(executeExtend).toHaveBeenCalledWith({
        cost: 40,
        duration: 5,
        model: 'extend-model',
        prompt: '',
      }),
    );
    expect(clearExtendConfirm).toHaveBeenCalledTimes(1);
  });

  it('closes without starting anything on Escape', () => {
    const executeUpscale = vi.fn();
    const clearUpscaleConfirm = vi.fn();
    render(
      <MasonryConfirmBridge
        clearUpscaleConfirm={clearUpscaleConfirm}
        executeUpscale={executeUpscale}
        upscaleConfirmData={{
          cost: 100,
          ingredient: null,
          modelKey: 'topaz',
          videoModelOptions: modelOptions,
        }}
      />,
    );

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    expect(clearUpscaleConfirm).toHaveBeenCalledTimes(1);
    expect(executeUpscale).not.toHaveBeenCalled();
  });

  it('translates into the picked languages, never the one already spoken', async () => {
    const sent: string[][] = [];
    const clearTranslate = vi.fn();
    render(
      <MasonryConfirmBridge
        {...defaultProps}
        clearTranslate={clearTranslate}
        executeTranslate={async (languages) => {
          sent.push(languages);
        }}
        translateIngredient={{ ...sourceVideo, language: 'en' } as IIngredient}
      />,
    );

    const confirm = screen.getByRole('button', { name: 'confirmAction' });
    expect(confirm).toBeDisabled();
    expect(
      screen.queryByRole('checkbox', { name: 'English' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'French' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'German' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'French' }));
    fireEvent.click(confirm);

    await waitFor(() => expect(sent).toEqual([['de']]));
    // Still open with its picks: only a started translation closes it.
    expect(clearTranslate).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: 'German' })).toBeChecked();
  });
});
