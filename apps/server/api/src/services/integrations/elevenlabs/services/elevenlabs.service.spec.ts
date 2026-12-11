import type { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { ApiKeyCategory, FileInputType } from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';

const clientConstructor = vi.fn();
const forcedAlignmentCreate = vi.fn();
const ivcCreate = vi.fn();
const textToSpeechConvert = vi.fn();
const voicesDelete = vi.fn();
const voicesGet = vi.fn();
const voicesSearch = vi.fn();

vi.mock('@elevenlabs/elevenlabs-js', () => ({
  ElevenLabsClient: function ElevenLabsClient(this: never, options: unknown) {
    clientConstructor(options);
    return {
      forcedAlignment: { create: forcedAlignmentCreate },
      textToSpeech: { convertWithTimestamps: textToSpeechConvert },
      voices: {
        delete: voicesDelete,
        get: voicesGet,
        ivc: { create: ivcCreate },
        search: voicesSearch,
      },
    };
  },
}));

const createReadStream = vi.fn(() => 'read-stream');

vi.mock('node:fs', () => ({
  default: { createReadStream },
}));

const { ElevenLabsService } = await import('./elevenlabs.service');

function createHarness() {
  const configService = {
    get: vi.fn((key: string) =>
      key === 'ELEVENLABS_MODEL' ? 'eleven_multilingual_v2' : undefined,
    ),
  } as unknown as ConfigService;
  const loggerService = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  } as unknown as LoggerService;
  const getApiKey = vi.fn().mockReturnValue('env-key');
  const apiKeyHelperService = { getApiKey } as unknown as ApiKeyHelperService;
  const uploadToS3 = vi.fn();
  const filesClientService = { uploadToS3 } as unknown as FilesClientService;

  return {
    getApiKey,
    loggerService,
    service: new ElevenLabsService(
      runtimeSettingsMock(configService),
      loggerService,
      apiKeyHelperService,
      filesClientService,
    ),
    uploadToS3,
  };
}

describe('ElevenLabsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    voicesSearch.mockResolvedValue({ hasMore: false, voices: [] });
    textToSpeechConvert.mockResolvedValue({ audioBase64: 'AAAA' });
    ivcCreate.mockResolvedValue({ voiceId: 'voice-new' });
    voicesDelete.mockResolvedValue(undefined);
    forcedAlignmentCreate.mockResolvedValue({ words: [] });
  });

  it('forwards explicit language and voice speed without changing existing defaults', async () => {
    const { service } = createHarness();
    const result = await service.textToSpeech(
      'voice',
      'Hola',
      'org',
      'user',
      'byok',
      { languageCode: 'es', speed: 1.1 },
    );
    expect(result).toMatchObject({ audioBase64: 'AAAA' });
    expect(textToSpeechConvert).toHaveBeenCalledWith(
      'voice',
      expect.objectContaining({
        languageCode: 'es',
        voiceSettings: { speed: 1.1 },
      }),
    );
  });

  it('rejects invalid speed before invoking synthesis', async () => {
    const { service } = createHarness();
    await expect(
      service.textToSpeech(
        'voice',
        'Hola',
        undefined,
        undefined,
        'customer-key',
        {
          speed: 2,
        },
      ),
    ).rejects.toThrow('between 0.7 and 1.2');
    expect(textToSpeechConvert).not.toHaveBeenCalled();
  });

  describe('client construction', () => {
    it('builds a single cached client from the configured API key', async () => {
      const { getApiKey, service } = createHarness();

      const first = await service.getVoices();
      const second = await service.getVoices();

      expect(second).toEqual(first);
      expect(getApiKey).toHaveBeenCalledWith(ApiKeyCategory.ELEVENLABS);
      expect(clientConstructor).toHaveBeenCalledTimes(1);
      expect(clientConstructor).toHaveBeenCalledWith({ apiKey: 'env-key' });
    });

    it('builds a fresh uncached client for a BYOK override', async () => {
      const { getApiKey, service } = createHarness();

      const first = await service.searchAccountVoices('byok-key', {});
      const second = await service.searchAccountVoices('byok-key', {});

      expect(first).toEqual({
        hasMore: false,
        nextPageToken: null,
        voices: [],
      });
      expect(second).toEqual(first);
      expect(getApiKey).not.toHaveBeenCalled();
      expect(clientConstructor).toHaveBeenCalledTimes(2);
      expect(clientConstructor).toHaveBeenCalledWith({ apiKey: 'byok-key' });
    });
  });

  describe('getVoices', () => {
    it('reads only default and Voice Library voices for the shared catalog', async () => {
      const { service } = createHarness();
      voicesSearch.mockImplementation(
        async (request: { voiceType: string; nextPageToken?: string }) => {
          if (request.voiceType === 'default' && !request.nextPageToken) {
            return {
              hasMore: true,
              nextPageToken: 'default-2',
              voices: [
                {
                  name: 'Rachel',
                  previewUrl: 'https://cdn.test/rachel.mp3',
                  voiceId: 'v1',
                },
              ],
            };
          }
          if (request.voiceType === 'default') {
            return { hasMore: false, voices: [{ voiceId: 'v2' }] };
          }
          return { hasMore: false, voices: [{ voiceId: 'v1' }] };
        },
      );

      await expect(service.getVoices()).resolves.toEqual([
        {
          name: 'Rachel',
          preview: 'https://cdn.test/rachel.mp3',
          voiceId: 'v1',
        },
        { name: 'Untitled Voice', preview: undefined, voiceId: 'v2' },
      ]);
      expect(voicesSearch.mock.calls.map(([request]) => request)).toEqual([
        { pageSize: 100, voiceType: 'default' },
        { nextPageToken: 'default-2', pageSize: 100, voiceType: 'default' },
        { pageSize: 100, voiceType: 'community' },
      ]);
    });

    it('warns when the page cap leaves catalog voices unread', async () => {
      const { loggerService, service } = createHarness();
      voicesSearch.mockImplementation(async (request: { voiceType: string }) =>
        request.voiceType === 'community'
          ? { hasMore: true, nextPageToken: 'more', voices: [] }
          : { hasMore: false, voices: [] },
      );

      const voices = await service.getVoices();

      expect(voices).toEqual([]);
      expect(loggerService.warn).toHaveBeenCalledTimes(1);
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('catalog page cap reached'),
        { maxVoices: 2000, voiceType: 'community' },
      );
    });

    it('logs and rethrows a provider failure', async () => {
      const { loggerService, service } = createHarness();
      const providerError = new Error('unauthorized');
      voicesSearch.mockRejectedValue(providerError);

      await expect(service.getVoices()).rejects.toThrowError(providerError);
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        providerError,
      );
    });
  });

  describe('searchAccountVoices', () => {
    it('pages the connected account with its own key and next-page token', async () => {
      const { getApiKey, service } = createHarness();
      voicesSearch.mockResolvedValue({
        hasMore: true,
        nextPageToken: 'page-3',
        voices: [
          {
            category: 'cloned',
            name: 'Founder',
            previewUrl: 'https://cdn.test/founder.mp3',
            voiceId: 'clone-1',
          },
          {
            category: 'professional',
            fineTuning: { state: { eleven_multilingual_v2: 'fine_tuning' } },
            name: 'Studio',
            voiceId: 'pvc-1',
          },
        ],
      });

      const page = await service.searchAccountVoices('account-key', {
        nextPageToken: 'page-2',
        pageSize: 500,
        search: 'founder',
      });

      expect(getApiKey).not.toHaveBeenCalled();
      expect(clientConstructor).toHaveBeenCalledWith({ apiKey: 'account-key' });
      expect(voicesSearch).toHaveBeenCalledWith({
        nextPageToken: 'page-2',
        pageSize: 100,
        search: 'founder',
        voiceType: 'non-default',
      });
      expect(page).toEqual({
        hasMore: true,
        nextPageToken: 'page-3',
        voices: [
          {
            availability: 'available',
            category: 'cloned',
            name: 'Founder',
            preview: 'https://cdn.test/founder.mp3',
            restriction: null,
            voiceId: 'clone-1',
          },
          {
            availability: 'unavailable',
            category: 'professional',
            name: 'Studio',
            preview: null,
            restriction:
              'This professional clone has not finished training in ElevenLabs.',
            voiceId: 'pvc-1',
          },
        ],
      });
    });

    it('ends pagination when the provider reports no more voices', async () => {
      const { service } = createHarness();
      voicesSearch.mockResolvedValue({
        hasMore: false,
        nextPageToken: 'stale',
        voices: [],
      });

      await expect(
        service.searchAccountVoices('account-key', {}),
      ).resolves.toMatchObject({ hasMore: false, nextPageToken: null });
    });
  });

  describe('isPublicCatalogVoice', () => {
    it('accepts a voice the platform key reaches as a public voice', async () => {
      const { service } = createHarness();
      voicesSearch
        .mockResolvedValueOnce({ hasMore: false, voices: [] })
        .mockResolvedValueOnce({
          hasMore: false,
          voices: [{ voiceId: 'lib-1' }],
        });

      await expect(service.isPublicCatalogVoice('lib-1')).resolves.toBe(true);
      expect(voicesSearch).toHaveBeenCalledWith({
        pageSize: 1,
        voiceIds: ['lib-1'],
        voiceType: 'community',
      });
    });

    it('rejects a private platform voice', async () => {
      const { service } = createHarness();

      await expect(service.isPublicCatalogVoice('private-1')).resolves.toBe(
        false,
      );
    });
  });

  describe('textToSpeech', () => {
    it('requests the configured model at a fixed output format', async () => {
      const { service } = createHarness();
      textToSpeechConvert.mockResolvedValue({ audioBase64: 'BBBB' });

      await expect(
        service.textToSpeech(
          'v1',
          'hello',
          undefined,
          undefined,
          'customer-key',
        ),
      ).resolves.toEqual({
        audioBase64: 'BBBB',
      });
      expect(textToSpeechConvert).toHaveBeenCalledWith('v1', {
        modelId: 'eleven_multilingual_v2',
        outputFormat: 'mp3_44100_128',
        text: 'hello',
      });
    });
  });

  describe('generateAndUploadAudio', () => {
    it('speaks with the catalog-selected model instead of the platform setting', async () => {
      const { service, uploadToS3 } = createHarness();
      textToSpeechConvert.mockResolvedValue({ audioBase64: 'AAAA' });
      uploadToS3.mockResolvedValue({ publicUrl: 'https://cdn/x.mp3' });

      await service.generateAndUploadAudio(
        'v1',
        'hello',
        'ingredient-1',
        undefined,
        undefined,
        'customer-key',
        { modelId: 'eleven_flash_v2_5' },
      );

      expect(textToSpeechConvert).toHaveBeenCalledWith('v1', {
        modelId: 'eleven_flash_v2_5',
        outputFormat: 'mp3_44100_128',
        text: 'hello',
      });
    });

    it('uploads the decoded audio and returns the CDN url', async () => {
      const { service, uploadToS3 } = createHarness();
      textToSpeechConvert.mockResolvedValue({
        audioBase64: Buffer.from('audio-bytes').toString('base64'),
        normalizedAlignment: { characterEndTimesSeconds: [0.5, 1.25, 3.75] },
      });
      uploadToS3.mockResolvedValue({ publicUrl: 'https://cdn.test/a.mp3' });

      const result = await service.generateAndUploadAudio(
        'v1',
        'hello',
        'ingredient-1',
        undefined,
        undefined,
        'customer-key',
      );

      expect(uploadToS3).toHaveBeenCalledWith('ingredient-1', 'musics', {
        contentType: 'audio/mpeg',
        data: Buffer.from('audio-bytes'),
        type: FileInputType.BUFFER,
      });
      expect(result.audioUrl).toBe('https://cdn.test/a.mp3');
      expect(result.duration).toBe(3.75);
    });

    it('returns word timings from the alignment of the text as sent', async () => {
      const { service, uploadToS3 } = createHarness();
      textToSpeechConvert.mockResolvedValue({
        alignment: {
          characters: ['H', 'i', ' ', 'y', 'o', 'u'],
          characterStartTimesSeconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5],
          characterEndTimesSeconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
        },
        audioBase64: 'AAAA',
        // The normalised text spells things out, so its words differ.
        normalizedAlignment: {
          characters: ['H', 'i'],
          characterStartTimesSeconds: [0, 0.1],
          characterEndTimesSeconds: [0.1, 0.2],
        },
      });
      uploadToS3.mockResolvedValue({ publicUrl: 'https://cdn.test/a.mp3' });

      const result = await service.generateAndUploadAudio(
        'v1',
        'Hi you',
        'ingredient-1',
        undefined,
        undefined,
        'customer-key',
      );

      expect(result.wordTimings).toEqual([
        { startSeconds: 0, endSeconds: 0.2 },
        { startSeconds: 0.3, endSeconds: 0.6 },
      ]);
    });

    it('returns no word timings when the provider sent only end times', async () => {
      const { service, uploadToS3 } = createHarness();
      textToSpeechConvert.mockResolvedValue({
        alignment: { characterEndTimesSeconds: [1, 2] },
        audioBase64: 'AAAA',
      });
      uploadToS3.mockResolvedValue({ publicUrl: 'https://cdn.test/a.mp3' });

      const result = await service.generateAndUploadAudio(
        'v1',
        'hello',
        'ingredient-1',
        undefined,
        undefined,
        'customer-key',
      );

      expect(result).not.toHaveProperty('wordTimings');
    });

    it('falls back to the raw alignment when no normalised one is present', async () => {
      const { service, uploadToS3 } = createHarness();
      textToSpeechConvert.mockResolvedValue({
        alignment: { characterEndTimesSeconds: [1, 2] },
        audioBase64: 'AAAA',
      });
      uploadToS3.mockResolvedValue({ publicUrl: 'https://cdn.test/a.mp3' });

      await expect(
        service.generateAndUploadAudio(
          'v1',
          'hello',
          'ingredient-1',
          undefined,
          undefined,
          'customer-key',
        ),
      ).resolves.toMatchObject({ duration: 2 });
    });

    it('prefers the duration reported by the upload service', async () => {
      const { service, uploadToS3 } = createHarness();
      textToSpeechConvert.mockResolvedValue({
        alignment: { characterEndTimesSeconds: [1, 2] },
        audioBase64: 'AAAA',
      });
      uploadToS3.mockResolvedValue({
        duration: 9.5,
        publicUrl: 'https://cdn.test/a.mp3',
      });

      await expect(
        service.generateAndUploadAudio(
          'v1',
          'hello',
          'ingredient-1',
          undefined,
          undefined,
          'customer-key',
        ),
      ).resolves.toMatchObject({ duration: 9.5 });
    });

    it('reports a zero duration when no alignment is returned', async () => {
      const { service, uploadToS3 } = createHarness();
      textToSpeechConvert.mockResolvedValue({ audioBase64: 'AAAA' });
      uploadToS3.mockResolvedValue({ publicUrl: 'https://cdn.test/a.mp3' });

      await expect(
        service.generateAndUploadAudio(
          'v1',
          'hello',
          'ingredient-1',
          undefined,
          undefined,
          'customer-key',
        ),
      ).resolves.toMatchObject({ duration: 0 });
    });

    it('reports a zero duration for an empty alignment array', async () => {
      const { service, uploadToS3 } = createHarness();
      textToSpeechConvert.mockResolvedValue({
        audioBase64: 'AAAA',
        normalizedAlignment: { characterEndTimesSeconds: [] },
      });
      uploadToS3.mockResolvedValue({ publicUrl: 'https://cdn.test/a.mp3' });

      await expect(
        service.generateAndUploadAudio(
          'v1',
          'hello',
          'ingredient-1',
          undefined,
          undefined,
          'customer-key',
        ),
      ).resolves.toMatchObject({ duration: 0 });
    });

    it('fails loudly when the upload yields no public url', async () => {
      const { loggerService, service, uploadToS3 } = createHarness();
      uploadToS3.mockResolvedValue({ publicUrl: undefined });

      await expect(
        service.generateAndUploadAudio(
          'v1',
          'hello',
          'ingredient-1',
          undefined,
          undefined,
          'customer-key',
        ),
      ).rejects.toThrowError('Failed to get public URL after upload');
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('logs and rethrows an upload failure', async () => {
      const { loggerService, service, uploadToS3 } = createHarness();
      const uploadError = new Error('S3 unavailable');
      uploadToS3.mockRejectedValue(uploadError);

      await expect(
        service.generateAndUploadAudio(
          'v1',
          'hello',
          'ingredient-1',
          undefined,
          undefined,
          'customer-key',
        ),
      ).rejects.toThrowError(uploadError);
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        uploadError,
      );
    });
  });

  describe('cloneVoice', () => {
    it('submits every sample with a generated filename', async () => {
      const { service } = createHarness();

      await expect(
        service.cloneVoice(
          'My Voice',
          [Buffer.from('one'), Buffer.from('two')],
          undefined,
          'customer-key',
        ),
      ).resolves.toEqual({ name: 'My Voice', voiceId: 'voice-new' });

      expect(ivcCreate).toHaveBeenCalledWith({
        files: [
          {
            contentLength: 3,
            contentType: 'audio/mpeg',
            data: Buffer.from('one'),
            filename: 'voice-sample-1.mp3',
          },
          {
            contentLength: 3,
            contentType: 'audio/mpeg',
            data: Buffer.from('two'),
            filename: 'voice-sample-2.mp3',
          },
        ],
        name: 'My Voice',
      });
    });

    it('forwards optional description and noise-removal flags', async () => {
      const { service } = createHarness();

      const cloned = await service.cloneVoice(
        'My Voice',
        [Buffer.from('one')],
        {
          description: 'warm narrator',
          removeBackgroundNoise: false,
        },
        'customer-key',
      );

      expect(cloned).toEqual({ name: 'My Voice', voiceId: 'voice-new' });
      expect(ivcCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'warm narrator',
          removeBackgroundNoise: false,
        }),
      );
    });

    it('logs and rethrows a provider failure', async () => {
      const { loggerService, service } = createHarness();
      const providerError = new Error('quota exceeded');
      ivcCreate.mockRejectedValue(providerError);

      await expect(
        service.cloneVoice(
          'My Voice',
          [Buffer.from('one')],
          undefined,
          'customer-key',
        ),
      ).rejects.toThrowError(providerError);
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('deleteVoice', () => {
    it('delegates to the provider', async () => {
      const { service } = createHarness();

      await expect(
        service.deleteVoice('v1', 'customer-key'),
      ).resolves.toBeUndefined();
      expect(voicesDelete).toHaveBeenCalledWith('v1');
    });

    it('logs and rethrows a provider failure', async () => {
      const { loggerService, service } = createHarness();
      const providerError = new Error('not found');
      voicesDelete.mockRejectedValue(providerError);

      await expect(
        service.deleteVoice('v1', 'customer-key'),
      ).rejects.toThrowError(providerError);
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('forcedAlignment', () => {
    it('streams the file and renders SRT cues from the word timings', async () => {
      const { service } = createHarness();
      forcedAlignmentCreate.mockResolvedValue({
        words: [
          { end: 1.5, start: 0, text: 'Hello' },
          { end: 3.25, start: 1.5, text: 'world' },
        ],
      });

      const srt = await service.forcedAlignment(
        '/tmp/a.mp3',
        'Hello world',
        undefined,
        undefined,
        'customer-key',
      );

      expect(createReadStream).toHaveBeenCalledWith('/tmp/a.mp3');
      expect(forcedAlignmentCreate).toHaveBeenCalledWith({
        file: 'read-stream',
        text: 'Hello world',
      });
      expect(srt).toBe(
        '1\n00:00:00,000 --> 00:00:01,500\nHello\n\n2\n00:00:01,500 --> 00:00:03,250\nworld\n',
      );
    });

    it('renders timestamps past the one minute mark', async () => {
      const { service } = createHarness();
      forcedAlignmentCreate.mockResolvedValue({
        words: [{ end: 3661.125, start: 61.5, text: 'late' }],
      });

      const srt = await service.forcedAlignment(
        '/tmp/a.mp3',
        'late',
        undefined,
        undefined,
        'customer-key',
      );

      expect(srt).toBe('1\n00:01:01,500 --> 01:01:01,125\nlate\n');
    });

    it('returns an empty document when no words are aligned', async () => {
      const { service } = createHarness();

      await expect(
        service.forcedAlignment(
          '/tmp/a.mp3',
          'nothing',
          undefined,
          undefined,
          'customer-key',
        ),
      ).resolves.toBe('');
    });

    it('logs and rethrows a provider failure', async () => {
      const { loggerService, service } = createHarness();
      const providerError = new Error('unsupported media');
      forcedAlignmentCreate.mockRejectedValue(providerError);

      await expect(
        service.forcedAlignment(
          '/tmp/a.mp3',
          'text',
          undefined,
          undefined,
          'customer-key',
        ),
      ).rejects.toThrowError(providerError);
      expect(loggerService.error).toHaveBeenCalled();
    });
  });
});
