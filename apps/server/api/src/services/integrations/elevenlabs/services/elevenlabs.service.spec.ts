import type { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { classifyElevenLabsFailure } from '@api/services/integrations/elevenlabs/elevenlabs-error.util';
import { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { ApiKeyCategory, FileInputType } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';

const fetchMock = vi.fn<typeof fetch>();

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** The requests ElevenLabs received, as it would read them. */
function sentRequests() {
  return fetchMock.mock.calls.map(([target, init]) => {
    const url = new URL(String(target));
    const body = init?.body;
    return {
      form: body instanceof FormData ? body : undefined,
      json: typeof body === 'string' ? JSON.parse(body) : undefined,
      key: new Headers(init?.headers).get('xi-api-key'),
      request: `${init?.method} ${url.pathname}${url.search}`,
    };
  });
}

function createHarness() {
  const configService = asConfigService({
    get: vi.fn((key: string) =>
      key === 'ELEVENLABS_MODEL' ? 'eleven_multilingual_v2' : undefined,
    ),
  });
  const loggerService = createMockLogger();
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
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('forwards explicit language and voice speed without changing existing defaults', async () => {
    const { service } = createHarness();
    fetchMock.mockResolvedValue(reply({ audio_base64: 'AAAA' }));
    const result = await service.textToSpeech(
      'voice',
      'Hola',
      'org',
      'user',
      'byok',
      { languageCode: 'es', speed: 1.1 },
    );
    expect(result).toMatchObject({ audioBase64: 'AAAA' });
    expect(sentRequests()[0]?.json).toMatchObject({
      language_code: 'es',
      voice_settings: { speed: 1.1 },
    });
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
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('keys', () => {
    beforeEach(() => {
      fetchMock.mockImplementation(async () =>
        reply({ has_more: false, voices: [] }),
      );
    });

    it('reads the shared catalog with the platform key', async () => {
      const { getApiKey, service } = createHarness();

      await service.isPublicCatalogVoice('voice-1');

      expect(getApiKey).toHaveBeenCalledWith(ApiKeyCategory.ELEVENLABS);
      expect(sentRequests().map(({ key }) => key)).toEqual([
        'env-key',
        'env-key',
      ]);
    });

    it("reads an account with only that account's key", async () => {
      const { getApiKey, service } = createHarness();

      await expect(
        service.searchAccountVoices('byok-key', {}),
      ).resolves.toEqual({ hasMore: false, nextPageToken: null, voices: [] });

      expect(getApiKey).not.toHaveBeenCalled();
      expect(sentRequests().map(({ key }) => key)).toEqual(['byok-key']);
    });
  });

  describe('getVoices', () => {
    it('reads default and Voice Library voices', async () => {
      const { service } = createHarness();
      fetchMock.mockImplementation(async (target) => {
        const url = new URL(String(target));
        if (url.searchParams.get('voice_type') === 'community') {
          return reply({ has_more: false, voices: [{ voice_id: 'v1' }] });
        }
        return url.searchParams.has('next_page_token')
          ? reply({ has_more: false, voices: [{ name: null, voice_id: 'v2' }] })
          : reply({
              has_more: true,
              next_page_token: 'default-2',
              voices: [
                {
                  name: 'Rachel',
                  preview_url: 'https://cdn.test/rachel.mp3',
                  voice_id: 'v1',
                },
              ],
            });
      });

      await expect(service.getVoices()).resolves.toEqual([
        {
          name: 'Rachel',
          preview: 'https://cdn.test/rachel.mp3',
          voiceId: 'v1',
        },
        { name: 'Untitled Voice', preview: undefined, voiceId: 'v2' },
      ]);
      expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
        'https://api.elevenlabs.io/v2/voices?page_size=100&voice_type=default',
        'https://api.elevenlabs.io/v2/voices?page_size=100&voice_type=default&next_page_token=default-2',
        'https://api.elevenlabs.io/v2/voices?page_size=100&voice_type=community',
      ]);
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
        headers: { 'xi-api-key': 'env-key' },
      });
    });

    it('warns when the page cap leaves catalog voices unread', async () => {
      const { loggerService, service } = createHarness();
      fetchMock.mockImplementation(async (target) =>
        String(target).includes('voice_type=community')
          ? reply({ has_more: true, next_page_token: 'more', voices: [] })
          : reply({ has_more: false, voices: [] }),
      );

      await expect(service.getVoices()).resolves.toEqual([]);
      expect(loggerService.warn).toHaveBeenCalledTimes(1);
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('catalog page cap reached'),
        { maxVoices: 2000, voiceType: 'community' },
      );
    });

    it('repeats a page the provider could not serve for a moment', async () => {
      vi.useFakeTimers();
      const { service } = createHarness();
      fetchMock
        .mockResolvedValueOnce(reply({}, 503))
        .mockImplementation(async () => reply({ has_more: false, voices: [] }));

      const voices = service.getVoices();
      await vi.runAllTimersAsync();

      await expect(voices).resolves.toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('logs and rethrows a refusal without repeating it', async () => {
      const { loggerService, service } = createHarness();
      fetchMock.mockImplementation(async () => reply({}, 401));

      await expect(service.getVoices()).rejects.toMatchObject({
        statusCode: 401,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        expect.any(Error),
      );
    });
  });

  describe('searchAccountVoices', () => {
    it('pages the connected account with its own key and next-page token', async () => {
      const { getApiKey, service } = createHarness();
      fetchMock.mockResolvedValue(
        reply({
          has_more: true,
          next_page_token: 'page-3',
          voices: [
            {
              category: 'cloned',
              fine_tuning: null,
              name: 'Founder',
              preview_url: 'https://cdn.test/founder.mp3',
              voice_id: 'clone-1',
            },
            {
              category: 'professional',
              fine_tuning: { state: { eleven_multilingual_v2: 'fine_tuning' } },
              name: 'Studio',
              voice_id: 'pvc-1',
            },
            {
              name: 'Unverified',
              voice_id: 'new-1',
              voice_verification: {
                is_verified: false,
                requires_verification: true,
              },
            },
            {
              name: 'Blocked',
              safety_control: 'BAN',
              voice_id: 'ban-1',
            },
          ],
        }),
      );

      const page = await service.searchAccountVoices('account-key', {
        nextPageToken: 'page-2',
        pageSize: 500,
        search: 'founder',
      });

      expect(getApiKey).not.toHaveBeenCalled();
      expect(sentRequests()).toEqual([
        expect.objectContaining({
          key: 'account-key',
          request:
            'GET /v2/voices?page_size=100&voice_type=non-default&search=founder&next_page_token=page-2',
        }),
      ]);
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
          {
            availability: 'restricted',
            category: null,
            name: 'Unverified',
            preview: null,
            restriction: 'Verify this voice in ElevenLabs before using it.',
            voiceId: 'new-1',
          },
          {
            availability: 'unavailable',
            category: null,
            name: 'Blocked',
            preview: null,
            restriction: 'ElevenLabs has blocked this voice.',
            voiceId: 'ban-1',
          },
        ],
      });
    });

    it('ends pagination when the provider reports no more voices', async () => {
      const { service } = createHarness();
      fetchMock.mockResolvedValue(
        reply({ has_more: false, next_page_token: 'stale', voices: [] }),
      );

      await expect(
        service.searchAccountVoices('account-key', {}),
      ).resolves.toMatchObject({ hasMore: false, nextPageToken: null });
    });
  });

  describe('getAccountVoice', () => {
    it('reads one voice with the account key', async () => {
      const { service } = createHarness();
      fetchMock.mockResolvedValue(reply({ name: 'Mine', voice_id: 'v/1' }));

      await expect(
        service.getAccountVoice('account-key', 'v/1'),
      ).resolves.toMatchObject({ availability: 'available', voiceId: 'v/1' });
      expect(sentRequests()).toMatchObject([
        { key: 'account-key', request: 'GET /v1/voices/v%2F1' },
      ]);
    });

    it('keeps the status and body of a refusal', async () => {
      const { service } = createHarness();
      const body = { detail: { status: 'voice_not_found' } };
      fetchMock.mockResolvedValue(reply(body, 400));

      const refusal = await service
        .getAccountVoice('account-key', 'gone')
        .catch((error: unknown) => error);

      expect(refusal).toMatchObject({ body, statusCode: 400 });
      expect(classifyElevenLabsFailure(refusal)).toBe('voice-unavailable');
    });
  });

  describe('isPublicCatalogVoice', () => {
    it('accepts a voice the platform key reaches as a public voice', async () => {
      const { service } = createHarness();
      fetchMock
        .mockResolvedValueOnce(reply({ has_more: false, voices: [] }))
        .mockResolvedValueOnce(
          reply({ has_more: false, voices: [{ voice_id: 'lib-1' }] }),
        );

      await expect(service.isPublicCatalogVoice('lib-1')).resolves.toBe(true);
      expect(sentRequests()[1]?.request).toBe(
        'GET /v2/voices?page_size=1&voice_type=community&voice_ids=lib-1',
      );
    });

    it('rejects a private platform voice', async () => {
      const { service } = createHarness();
      fetchMock.mockImplementation(async () =>
        reply({ has_more: false, voices: [] }),
      );

      await expect(service.isPublicCatalogVoice('private-1')).resolves.toBe(
        false,
      );
    });
  });

  describe('textToSpeech', () => {
    it('requests the configured model at a fixed output format', async () => {
      const { service } = createHarness();
      fetchMock.mockResolvedValue(reply({ audio_base64: 'BBBB' }));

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
      expect(sentRequests()).toMatchObject([
        {
          json: { model_id: 'eleven_multilingual_v2', text: 'hello' },
          key: 'customer-key',
          request:
            'POST /v1/text-to-speech/v1/with-timestamps?output_format=mp3_44100_128',
        },
      ]);
    });
  });

  describe('generateAndUploadAudio', () => {
    it('speaks with the catalog-selected model instead of the platform setting', async () => {
      const { service, uploadToS3 } = createHarness();
      fetchMock.mockResolvedValue(reply({ audio_base64: 'AAAA' }));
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

      expect(sentRequests()).toMatchObject([
        {
          json: { model_id: 'eleven_flash_v2_5', text: 'hello' },
          key: 'customer-key',
          request:
            'POST /v1/text-to-speech/v1/with-timestamps?output_format=mp3_44100_128',
        },
      ]);
    });

    it('uploads the decoded audio and returns the CDN url', async () => {
      const { service, uploadToS3 } = createHarness();
      fetchMock.mockResolvedValue(
        reply({
          audio_base64: Buffer.from('audio-bytes').toString('base64'),
          normalized_alignment: {
            character_end_times_seconds: [0.5, 1.25, 3.75],
          },
        }),
      );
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
      fetchMock.mockResolvedValue(
        reply({
          alignment: {
            characters: ['H', 'i', ' ', 'y', 'o', 'u'],
            character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5],
            character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
          },
          audio_base64: 'AAAA',
          // The normalised text spells things out, so its words differ.
          normalized_alignment: {
            characters: ['H', 'i'],
            character_start_times_seconds: [0, 0.1],
            character_end_times_seconds: [0.1, 0.2],
          },
        }),
      );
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
      fetchMock.mockResolvedValue(
        reply({
          alignment: { character_end_times_seconds: [1, 2] },
          audio_base64: 'AAAA',
        }),
      );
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
      fetchMock.mockResolvedValue(
        reply({
          alignment: { character_end_times_seconds: [1, 2] },
          audio_base64: 'AAAA',
        }),
      );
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
      fetchMock.mockResolvedValue(
        reply({
          alignment: { character_end_times_seconds: [1, 2] },
          audio_base64: 'AAAA',
        }),
      );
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
      fetchMock.mockResolvedValue(reply({ audio_base64: 'AAAA' }));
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
      fetchMock.mockResolvedValue(
        reply({
          audio_base64: 'AAAA',
          normalized_alignment: { character_end_times_seconds: [] },
        }),
      );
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
      fetchMock.mockResolvedValue(reply({ audio_base64: 'AAAA' }));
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
      fetchMock.mockResolvedValue(reply({ audio_base64: 'AAAA' }));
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
      fetchMock.mockResolvedValue(reply({ voice_id: 'voice-new' }));

      await expect(
        service.cloneVoice(
          'My Voice',
          [Buffer.from('one'), Buffer.from('two')],
          { description: 'warm narrator', removeBackgroundNoise: false },
          'customer-key',
        ),
      ).resolves.toEqual({ name: 'My Voice', voiceId: 'voice-new' });

      const [sent] = sentRequests();
      expect(sent).toMatchObject({
        key: 'customer-key',
        request: 'POST /v1/voices/add',
      });
      const files = sent?.form?.getAll('files') as File[];
      expect(files.map(({ name, type }) => [name, type])).toEqual([
        ['voice-sample-1.mp3', 'audio/mpeg'],
        ['voice-sample-2.mp3', 'audio/mpeg'],
      ]);
      await expect(files[1]?.text()).resolves.toBe('two');
      expect(sent?.form?.get('name')).toBe('My Voice');
      expect(sent?.form?.get('description')).toBe('warm narrator');
      expect(sent?.form?.get('remove_background_noise')).toBe('false');
    });

    it('logs and rethrows a provider refusal', async () => {
      const { loggerService, service } = createHarness();
      fetchMock.mockResolvedValue(reply({ detail: 'quota exceeded' }, 402));

      await expect(
        service.cloneVoice(
          'My Voice',
          [Buffer.from('one')],
          undefined,
          'customer-key',
        ),
      ).rejects.toThrow('quota exceeded');
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('deleteVoice', () => {
    it('deletes the voice with the customer key', async () => {
      const { service } = createHarness();
      fetchMock.mockResolvedValue(reply({ status: 'ok' }));

      await expect(
        service.deleteVoice('v1', 'customer-key'),
      ).resolves.toBeUndefined();
      expect(sentRequests()).toMatchObject([
        { key: 'customer-key', request: 'DELETE /v1/voices/v1' },
      ]);
    });

    it('logs and rethrows a provider refusal', async () => {
      const { loggerService, service } = createHarness();
      fetchMock.mockResolvedValue(reply({ detail: 'not found' }, 404));

      await expect(
        service.deleteVoice('v1', 'customer-key'),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('changeVoice', () => {
    const speech = {
      contentType: 'audio/wav',
      data: Buffer.from('spoken words'),
      filename: 'speech.wav',
    };

    it("says the recording again on the organization's own key", async () => {
      const { service } = createHarness();
      fetchMock.mockResolvedValue(new Response('new voice'));

      const changed = await service.changeVoice('voice-1', speech, 'own-key');

      expect(changed.toString()).toBe('new voice');
      const [sent] = sentRequests();
      expect(sent).toMatchObject({
        key: 'own-key',
        request: 'POST /v1/voice-changer/voice-1?output_format=mp3_44100_128',
      });
      const audio = sent?.form?.get('audio') as File;
      expect([audio.name, audio.type]).toEqual(['speech.wav', 'audio/wav']);
      await expect(audio.text()).resolves.toBe('spoken words');
      expect(sent?.form?.get('model_id')).toBe('eleven_voice_changer_v2');
    });

    it('is never repeated, because a lost response may be billed', async () => {
      const { service } = createHarness();
      fetchMock.mockImplementation(async () => reply({}, 503));

      await expect(
        service.changeVoice('voice-1', speech, 'own-key'),
      ).rejects.toMatchObject({ statusCode: 503 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('never falls back to the platform key', async () => {
      const { service } = createHarness();

      await expect(service.changeVoice('voice-1', speech, '')).rejects.toThrow(
        'Connect your ElevenLabs account',
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
