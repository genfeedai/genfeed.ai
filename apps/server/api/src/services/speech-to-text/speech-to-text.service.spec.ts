import type { CacheService } from '@api/services/cache/cache.service';
import type { FilesSpeechLengthService } from '@api/services/files-microservice/client/files-speech-length.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { SpeechToTextService } from '@api/services/speech-to-text/speech-to-text.service';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import {
  SPEECH_TO_TEXT_TOO_LONG_MESSAGE,
  SPEECH_TO_TEXT_UNREADABLE_MESSAGE,
} from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { safeFetch } from '@libs/security/destination-guard';

vi.mock('@libs/security/destination-guard', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  safeFetch: vi.fn(),
}));

function setup(options: { balance?: number; seconds?: number } = {}) {
  const ledger = createStepChargeLedger({ balance: options.balance });
  const cache = new Map<string, unknown>();
  const provider = {
    calls: [] as unknown[],
    heldDuringCall: [] as number[],
    error: undefined as Error | undefined,
  };
  const measured: Buffer[] = [];
  const service = new SpeechToTextService(
    {
      measureSeconds: async (data: Buffer) => {
        measured.push(data);
        return options.seconds;
      },
    } as unknown as FilesSpeechLengthService,
    {
      transcribeAudio: async (request: unknown) => {
        provider.calls.push(request);
        provider.heldDuringCall.push(ledger.heldCredits());
        if (provider.error) throw provider.error;
        return { duration: 0, language: 'en', text: 'Hello world' };
      },
    } as unknown as ReplicateService,
    ledger.workCharge,
    {
      get: async (key: string) => cache.get(key) ?? null,
      set: async (key: string, value: unknown) => {
        cache.set(key, value);
        return true;
      },
    } as unknown as CacheService,
    createMockLogger(),
  );
  return { cache, ledger, measured, provider, service };
}

const audio = { data: Buffer.from('speech'), filename: 'clip.mp3' };
const actor = {
  description: 'Speech transcription',
  organizationId: testId('org'),
  userId: testId('user'),
};

describe('SpeechToTextService', () => {
  it.each([
    [1, 1],
    [30, 1],
    [31, 2],
    [1800, 60],
  ])(
    'charges %s seconds as %s credits, held before the provider runs',
    async (seconds, credits) => {
      const { ledger, provider, service } = setup({ seconds });

      await expect(service.transcribe(audio, actor)).resolves.toMatchObject({
        creditsUsed: credits,
        duration: seconds,
        text: 'Hello world',
      });
      expect(provider.heldDuringCall).toEqual([credits]);
      expect(ledger.charges).toEqual([credits]);
      expect(ledger.heldCredits()).toBe(0);
    },
  );

  it.each([
    ['just over 30 minutes', 1800.1, SPEECH_TO_TEXT_TOO_LONG_MESSAGE],
    ['a length nobody can read', undefined, SPEECH_TO_TEXT_UNREADABLE_MESSAGE],
    ['no sound at all', 0, SPEECH_TO_TEXT_UNREADABLE_MESSAGE],
  ])(
    'refuses %s before any charge or provider call',
    async (_case, seconds, message) => {
      const { ledger, provider, service } = setup({ seconds });

      await expect(service.transcribe(audio, actor)).rejects.toMatchObject({
        message,
        status: 422,
      });
      expect(provider.calls).toEqual([]);
      expect(ledger.balance()).toBe(100);
      expect(ledger.heldCredits()).toBe(0);
    },
  );

  it('refuses a wallet that cannot cover the length, before the provider runs', async () => {
    const { ledger, provider, service } = setup({ balance: 1, seconds: 31 });

    await expect(service.transcribe(audio, actor)).rejects.toThrow(
      'Insufficient credits: 2 required, 1 available',
    );
    expect(provider.calls).toEqual([]);
    expect(ledger.balance()).toBe(1);
  });

  it('charges nothing when the provider fails, and the next try once', async () => {
    const { ledger, provider, service } = setup({ seconds: 31 });
    provider.error = new Error('provider is down');

    await expect(service.transcribe(audio, actor)).rejects.toThrow(
      'provider is down',
    );
    expect(ledger.balance()).toBe(100);
    expect(ledger.heldCredits()).toBe(0);

    provider.error = undefined;
    await service.transcribe(audio, actor);
    expect(ledger.charges).toEqual([2]);
  });

  it('returns the first transcript for a repeated request, without a second charge or call', async () => {
    const { ledger, provider, service } = setup({ seconds: 31 });

    await service.transcribe(audio, actor);
    await expect(service.transcribe(audio, actor)).resolves.toMatchObject({
      creditsUsed: 0,
      text: 'Hello world',
    });
    expect(provider.calls).toHaveLength(1);
    expect(ledger.charges).toEqual([2]);
  });

  it('does not charge a repeat twice when the saved transcript is gone', async () => {
    const { cache, ledger, service } = setup({ seconds: 31 });

    await service.transcribe(audio, actor);
    cache.clear();
    await service.transcribe(audio, actor);
    expect(ledger.charges).toEqual([2]);
  });

  it('charges two identical requests at the same time once', async () => {
    const { ledger, service } = setup({ seconds: 31 });

    await Promise.all([
      service.transcribe(audio, actor),
      service.transcribe(audio, actor),
    ]);
    expect(ledger.charges).toEqual([2]);
    expect(ledger.heldCredits()).toBe(0);
  });

  it.each([
    ['another organization', { ...actor, organizationId: testId('org-2') }],
    ['another language', { ...actor, language: 'fr' }],
  ])('charges the same audio again for %s', async (_case, other) => {
    const { ledger, service } = setup({ seconds: 30 });

    await service.transcribe(audio, actor);
    await service.transcribe(audio, other);
    expect(ledger.charges).toEqual([1, 1]);
  });

  describe('from a link', () => {
    it('transcribes the same bytes it measured, never the link', async () => {
      vi.mocked(safeFetch).mockResolvedValue(new Response('linked speech'));
      const { measured, provider, service } = setup({ seconds: 30 });

      await service.transcribeUrl('https://example.com/a/talk.wav?x=1', actor);

      expect(measured.map(String)).toEqual(['linked speech']);
      expect(provider.calls).toEqual([
        expect.objectContaining({
          audio: {
            data: Buffer.from('linked speech'),
            filename: 'talk.wav',
            type: 'buffer',
          },
        }),
      ]);
    });

    it.each([
      ['is missing', () => new Response('gone', { status: 404 }), 'download'],
      [
        'is too large',
        () =>
          new Response('x', {
            headers: { 'content-length': String(26 * 1024 * 1024) },
          }),
        'larger than 25 MB',
      ],
    ])(
      'refuses a file that %s without a charge',
      async (_case, response, message) => {
        vi.mocked(safeFetch).mockResolvedValue(response());
        const { ledger, provider, service } = setup({ seconds: 30 });

        await expect(
          service.transcribeUrl('https://example.com/talk.mp3', actor),
        ).rejects.toMatchObject({
          message: expect.stringContaining(message),
          status: 422,
        });
        expect(provider.calls).toEqual([]);
        expect(ledger.balance()).toBe(100);
      },
    );
  });
});
