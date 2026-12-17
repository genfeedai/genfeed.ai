import { VoiceProvider } from '@genfeedai/contracts';
import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import { createQueryWrapper } from '@hooks/tests/query-wrapper';
import type { GenerateVoiceParams } from '@services/ingredients/voices.service';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STUDIO_ESTIMATE_DEBOUNCE_MS } from '@/features/studio/playground/hooks/useStudioGenerationEstimate';
import { useStudioSpeechEstimate } from '@/features/studio/playground/hooks/useStudioSpeechEstimate';

const mockQuote = vi.fn();
const authState = vi.hoisted(() => ({
  getToken: vi.fn(async () => 'stub-token'),
  orgId: 'org-a',
  sessionId: 'session-a',
  userId: 'user-1',
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => authState,
}));
vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://api.example.test' },
}));
vi.mock('@services/ingredients/voices.service', () => ({
  VoicesService: { getInstance: () => ({ quoteSpeech: mockQuote }) },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const speech: GenerateVoiceParams = {
  autoSelectModel: true,
  speed: 1,
  text: 'Hello',
  voiceId: 'voice-1',
  voiceProvider: VoiceProvider.ELEVENLABS,
};
const quoted = (credits: number, billingMode = 'platform') => ({
  billingMode,
  characters: 5,
  credits,
  modelKey: 'elevenlabs/speech',
});

async function settle(): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(STUDIO_ESTIMATE_DEBOUNCE_MS + 1));
  // The read starts once the settled script has rendered.
  await act(() => vi.advanceTimersByTimeAsync(1));
}

describe('useStudioSpeechEstimate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockQuote.mockReset();
    authState.orgId = 'org-a';
  });
  afterEach(() => vi.useRealTimers());

  it('prices the narration, carrying an own-key quote through', async () => {
    mockQuote.mockResolvedValue(quoted(0, 'byok'));
    const { result } = renderHook(() => useStudioSpeechEstimate(speech), {
      wrapper: createQueryWrapper(),
    });
    expect(result.current).toEqual({ credits: null, status: 'loading' });

    await settle();

    expect(result.current).toEqual({
      billingMode: 'byok',
      credits: 0,
      status: 'estimated',
    });
  });

  it('never asks for a price without something to speak', async () => {
    const { result } = renderHook(() => useStudioSpeechEstimate(null), {
      wrapper: createQueryWrapper(),
    });
    await settle();

    expect(result.current.unavailableReason).toBe(
      AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
    );
    expect(mockQuote).not.toHaveBeenCalled();
  });

  it('reports a failed price check as an error', async () => {
    mockQuote.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useStudioSpeechEstimate(speech), {
      wrapper: createQueryWrapper(),
    });
    await settle();

    expect(result.current).toEqual({
      credits: null,
      status: 'unavailable',
      unavailableReason: AgentGenerationQuoteUnavailableReason.ERROR,
    });
  });

  it.each(['script', 'organization'])(
    'drops the old price and aborts its request when the %s changes',
    async (changed) => {
      let resolveFirst: (value: unknown) => void = () => undefined;
      let firstSignal: AbortSignal | undefined;
      mockQuote.mockImplementationOnce((_body, signal: AbortSignal) => {
        firstSignal = signal;
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      });
      mockQuote.mockResolvedValueOnce(quoted(9));
      const { result, rerender } = renderHook(
        ({ request }) => useStudioSpeechEstimate(request),
        { initialProps: { request: speech }, wrapper: createQueryWrapper() },
      );
      await settle();

      if (changed === 'organization') authState.orgId = 'org-b';
      rerender({
        request:
          changed === 'script' ? { ...speech, text: 'Hello again' } : speech,
      });
      expect(firstSignal?.aborted).toBe(true);
      resolveFirst(quoted(1));
      await settle();

      expect(result.current.credits).toBe(9);
    },
  );
});
