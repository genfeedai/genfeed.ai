import { VoiceProvider } from '@genfeedai/contracts';
import type { StudioPlaygroundSettings } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudioAvatarAudioControls from '@/features/studio/playground/components/StudioAvatarAudioControls';
import { getDefaultStudioPlaygroundSettings } from '@/features/studio/playground/utils/studio-playground-settings';

const mocks = vi.hoisted(() => ({ estimate: vi.fn(), generate: vi.fn() }));

vi.mock('@/hooks/data/billing/use-topbar-balances/use-topbar-balances', () => ({
  useTopbarBalances: () => ({ genfeedBalance: 100 }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ generate: mocks.generate }),
}));
vi.mock('@/features/studio/playground/hooks/useStudioSpeechEstimate', () => ({
  useStudioSpeechEstimate: mocks.estimate,
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@ui/media-player/MediaPlayer', () => ({
  default: ({ src }: { src: string }) => (
    <div data-testid="narration">{src}</div>
  ),
}));

const initial: StudioPlaygroundSettings = {
  ...getDefaultStudioPlaygroundSettings('avatar'),
  voiceId: 'voice-1',
  voiceRef: {
    externalVoiceId: 'voice-1',
    provider: VoiceProvider.ELEVENLABS,
    source: 'catalog',
  },
};

function Harness({
  script = 'Hello',
  settings: start = initial,
}: {
  script?: string;
  settings?: StudioPlaygroundSettings;
}) {
  const [settings, setSettings] = useState(start);
  return (
    <StudioAvatarAudioControls
      onSettingsChange={(patch) =>
        setSettings((current) => ({ ...current, ...patch }))
      }
      script={script}
      settings={settings}
    />
  );
}

describe('StudioAvatarAudioControls', () => {
  beforeEach(() => {
    mocks.generate.mockReset();
    mocks.estimate.mockReset().mockReturnValue({
      billingMode: 'platform',
      credits: 3,
      status: 'estimated',
    });
  });

  it('spends nothing until asked and keeps the price of a small job to itself', () => {
    render(<Harness />);

    expect(screen.queryByText(/credit|usage/i)).not.toBeInTheDocument();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('warns before a narration that takes a large share of what is left', () => {
    mocks.estimate.mockReturnValue({
      billingMode: 'platform',
      credits: 40,
      status: 'estimated',
    });
    render(<Harness />);

    expect(
      screen.getByText('Uses about 40% of your remaining usage'),
    ).toBeInTheDocument();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('plays the narration it generated and drops it once the script changes', async () => {
    mocks.generate.mockResolvedValue({
      cdnUrl: 'https://assets.test/narration.mp3',
      id: 'narration-1',
      ingredientUrl: 'https://assets.test/narration.mp3',
    });
    const { rerender } = render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: 'Listen first' }));

    expect(await screen.findByTestId('narration')).toHaveTextContent(
      'narration.mp3',
    );
    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Hello', voiceId: 'voice-1' }),
    );

    rerender(<Harness script="Hello again" />);
    expect(screen.queryByTestId('narration')).not.toBeInTheDocument();

    rerender(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Discard audio' }));
    expect(screen.queryByTestId('narration')).not.toBeInTheDocument();
  });

  it('says so when the narration fails, and can be tried again', async () => {
    mocks.generate.mockRejectedValue(new Error('down'));
    render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: 'Listen first' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Listen first' })).toBeEnabled();
  });

  it('stays away until there is a script and a voice to speak it', () => {
    const { container, rerender } = render(<Harness script="" />);
    expect(container).toBeEmptyDOMElement();

    rerender(
      <Harness key="no-voice" settings={{ ...initial, voiceId: undefined }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
