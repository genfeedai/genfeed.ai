import {
  mockError,
  mockFetch,
  mockJsonApiCollection,
  mockJsonApiResource,
  mockOk,
} from '@agent-tests/json-api-fetch.mock';
import {
  cloneVoice,
  createPrompt,
  createStudioHandoff,
  estimateGenerationCredits,
  generateIngredient,
  getClonedVoices,
  getGeneratedAsset,
  getModels,
  mergeVideos,
  reframeVideo,
  resizeVideo,
  setBrandVoiceDefaults,
  uploadAttachment,
} from '@genfeedai/agent/services/agent-api/agent-api.media';
import { AgentBaseApiService } from '@genfeedai/agent/services/agent-base-api.service';
import { ModelCategory } from '@genfeedai/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function makeApi(): AgentBaseApiService {
  return new AgentBaseApiService({
    baseUrl: 'http://api.test',
    getToken: vi.fn().mockResolvedValue('test-token'),
  });
}

function lastRequest(): { body?: string; url: string } {
  const call = mockFetch.mock.calls.at(-1);
  return { body: call?.[1]?.body as string | undefined, url: call?.[0] };
}

describe('agent-api.media', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('preserves the server generation receipt for the action card', async () => {
    const generationHarness = {
      originalPrompt: 'A cat',
      enhancedPrompt: 'A cat beside a window.',
      status: 'applied',
      source: 'brand',
      brandId: 'brand-1',
      appliedPacks: [],
    };
    mockJsonApiResource(
      {
        id: 'image-1',
        cdnUrl: 'https://cdn.test/image.png',
        generationHarness,
      },
      'ingredient',
    );
    const result = await generateIngredient(makeApi(), 'image', {
      text: 'A cat',
    });
    expect(result.generationHarness).toEqual(generationHarness);
  });

  it('getModels fetches the active model catalog', async () => {
    mockJsonApiCollection([{ id: 'model-1', name: 'Test Model' }], 'model');

    const result = await getModels(makeApi(), {
      category: ModelCategory.IMAGE,
      organizationId: 'org-1',
    });

    expect(result).toEqual([
      expect.objectContaining({ id: 'model-1', name: 'Test Model' }),
    ]);
    expect(lastRequest().url).toContain(
      'http://api.test/models?isActive=true&limit=100&category=image&organizationId=org-1',
    );
  });

  it('estimateGenerationCredits posts the prompt and category, never organizationId', async () => {
    mockOk({ credits: 4, isAvailable: true, modelKey: 'provider/model-x' });

    const result = await estimateGenerationCredits(makeApi(), {
      category: 'image',
      prompt: 'A futuristic city at sunset',
    });

    expect(result).toEqual({
      credits: 4,
      isAvailable: true,
      modelKey: 'provider/model-x',
    });
    const { body, url } = lastRequest();
    expect(url).toBe('http://api.test/router/estimate-generation-credits');
    expect(JSON.parse(body ?? '{}')).toEqual({
      category: 'image',
      prompt: 'A futuristic city at sunset',
    });
    expect(JSON.parse(body ?? '{}')).not.toHaveProperty('organizationId');
  });

  it('estimateGenerationCredits surfaces isAvailable:false without throwing', async () => {
    mockOk({ credits: null, isAvailable: false, modelKey: null });

    const result = await estimateGenerationCredits(makeApi(), {
      category: 'video',
      duration: 5,
      prompt: 'A drone shot over the ocean',
    });

    expect(result).toEqual({
      credits: null,
      isAvailable: false,
      modelKey: null,
    });
  });

  it('mergeVideos posts merge defaults', async () => {
    mockOk({ id: 'video-1', status: 'processing' });

    const result = await mergeVideos(makeApi(), ['a', 'b']);

    expect(result).toEqual({ id: 'video-1', status: 'processing' });
    const { body, url } = lastRequest();
    expect(url).toBe('http://api.test/videos/merge');
    expect(JSON.parse(body ?? '{}')).toMatchObject({
      category: 'video',
      ids: ['a', 'b'],
      isMuteVideoAudio: true,
      isResizeEnabled: false,
      transition: 'none',
      transitionDuration: 0.5,
    });
  });

  it('mergeVideos honors explicit options', async () => {
    mockOk({ id: 'video-1', status: 'processing' });

    await mergeVideos(makeApi(), ['a'], {
      isMuteVideoAudio: false,
      isResizeEnabled: true,
      transition: 'fade',
      transitionDuration: 1,
    });

    expect(JSON.parse(lastRequest().body ?? '{}')).toMatchObject({
      isMuteVideoAudio: false,
      isResizeEnabled: true,
      transition: 'fade',
      transitionDuration: 1,
    });
  });

  it('reframeVideo defaults to portrait and maps prompt to text', async () => {
    mockOk({ id: 'video-1', status: 'processing' });

    await reframeVideo(makeApi(), 'video-1', { prompt: 'focus on face' });

    const { body, url } = lastRequest();
    expect(url).toBe('http://api.test/videos/video-1/reframe');
    expect(JSON.parse(body ?? '{}')).toMatchObject({
      format: 'portrait',
      text: 'focus on face',
    });
  });

  it('resizeVideo posts width and height', async () => {
    mockOk({ id: 'video-1', status: 'processing' });

    await resizeVideo(makeApi(), 'video-1', 720, 1280);

    const { body, url } = lastRequest();
    expect(url).toBe('http://api.test/videos/video-1/resize');
    expect(JSON.parse(body ?? '{}')).toEqual({ height: 1280, width: 720 });
  });

  it('createPrompt unwraps the created prompt id', async () => {
    mockOk({ data: { id: 'prompt-1' } });

    const result = await createPrompt(makeApi(), {
      category: 'image',
      original: 'A red fox',
    });

    expect(result).toEqual({ id: 'prompt-1' });
    expect(lastRequest().url).toBe('http://api.test/prompts');
  });

  it('generateIngredient targets images or videos by type', async () => {
    mockJsonApiResource(
      {
        cdnUrl: 'https://cdn.test/ing-1.png',
        id: 'ing-1',
        status: 'completed',
      },
      'ingredient',
    );
    await expect(
      generateIngredient(makeApi(), 'image', { prompt: 'sunset' }),
    ).resolves.toEqual({
      id: 'ing-1',
      url: 'https://cdn.test/ing-1.png',
    });
    expect(lastRequest().url).toBe('http://api.test/images');
    expect(JSON.parse(lastRequest().body ?? '{}')).toMatchObject({
      prompt: 'sunset',
      waitForCompletion: true,
    });

    mockJsonApiResource({ id: 'ing-2', status: 'completed' }, 'ingredient');
    await expect(
      generateIngredient(makeApi(), 'video', { prompt: 'waves' }),
    ).resolves.toMatchObject({ id: 'ing-2' });
    expect(lastRequest().url).toBe('http://api.test/videos');
  });

  it('maps the canonical persisted CDN field to a renderable reconciliation URL', async () => {
    mockJsonApiCollection(
      [
        {
          cdnUrl: 'https://cdn.genfeed.ai/images/generated.png',
          id: 'ing-1',
          status: 'GENERATED',
        },
      ],
      'ingredient',
    );

    const result = await getGeneratedAsset(makeApi(), 'ing-1');

    expect(result).toMatchObject({
      id: 'ing-1',
      status: 'GENERATED',
      url: 'https://cdn.genfeed.ai/images/generated.png',
    });
  });

  it('cloneVoice posts the form data to the clone endpoint', async () => {
    mockJsonApiResource({ id: 'voice-1', name: 'My Voice' }, 'voice');
    const formData = new FormData();
    formData.append('name', 'My Voice');

    const result = await cloneVoice(makeApi(), formData);

    expect(result).toEqual(
      expect.objectContaining({ id: 'voice-1', name: 'My Voice' }),
    );
    expect(lastRequest().url).toBe('http://api.test/voices/clone');
  });

  it('getClonedVoices fetches the cloned voice collection', async () => {
    mockJsonApiCollection([{ id: 'voice-1', name: 'My Voice' }], 'voice');

    const result = await getClonedVoices(makeApi());

    expect(result).toHaveLength(1);
    expect(lastRequest().url).toBe('http://api.test/voices/cloned');
  });

  it('setBrandVoiceDefaults patches the brand agent config', async () => {
    mockOk({ data: null });

    const result = await setBrandVoiceDefaults(makeApi(), 'brand-1', {
      defaultVoiceId: 'voice-1',
    });

    expect(result).toBeUndefined();
    const { body, url } = lastRequest();
    expect(url).toBe('http://api.test/brands/brand-1/agent-config');
    expect(JSON.parse(body ?? '{}')).toEqual({ defaultVoiceId: 'voice-1' });
  });

  it('surfaces request errors from the API', async () => {
    mockError(500);

    await expect(resizeVideo(makeApi(), 'video-1', 10, 10)).rejects.toThrow(
      'Failed to resize video',
    );
  });

  it('createStudioHandoff posts the resolved payload and returns its id', async () => {
    mockOk({ id: 'handoff-1' });

    const result = await createStudioHandoff(makeApi(), {
      brandId: 'brand-1',
      modelKey: 'provider/model-x',
      outputs: 2,
      prompt: 'A futuristic city at sunset',
      type: 'image',
    });

    expect(result).toEqual({ id: 'handoff-1' });
    const { body, url } = lastRequest();
    expect(url).toBe('http://api.test/agent/studio-handoff');
    expect(JSON.parse(body ?? '{}')).toEqual({
      brandId: 'brand-1',
      modelKey: 'provider/model-x',
      outputs: 2,
      prompt: 'A futuristic city at sunset',
      type: 'image',
    });
  });
});

/** Stands in for the browser transport underneath the upload. */
class FakeXMLHttpRequest {
  static instances: FakeXMLHttpRequest[] = [];
  static nextStatus = 200;
  method = '';
  onloadend: ((event?: ProgressEvent) => void) | null = null;
  progressListeners: Array<(event: ProgressEvent) => void> = [];
  responseText = '';
  sentBody: unknown = null;
  status = 0;
  statusText = '';
  upload = {
    addEventListener: (
      event: string,
      listener: (event: ProgressEvent) => void,
    ) => {
      if (event === 'progress') {
        this.progressListeners.push(listener);
      }
    },
    removeEventListener: () => {
      // the fake is discarded after one request
    },
  };
  url = '';

  constructor() {
    FakeXMLHttpRequest.instances.push(this);
  }

  addEventListener(): void {
    // no download progress is reported
  }

  removeEventListener(): void {
    // no download progress is reported
  }

  getAllResponseHeaders(): string {
    return '';
  }

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  send(body: unknown): void {
    this.sentBody = body;
    this.status = FakeXMLHttpRequest.nextStatus;
    for (const listener of this.progressListeners) {
      listener({
        lengthComputable: true,
        loaded: 50,
        total: 100,
      } as ProgressEvent);
    }
    this.onloadend?.();
  }

  setRequestHeader(): void {
    // headers are irrelevant for the fake
  }
}

describe('uploadAttachment', () => {
  const realXhr = global.XMLHttpRequest;

  it.each([
    ['clip.mp4', 'video/mp4', 'VIDEO'],
    ['song.mp3', 'audio/mpeg', 'AUDIO'],
    ['photo.heic', 'image/heic', 'IMAGE'],
  ])('presigns %s as the %s category', async (name, type, category) => {
    global.XMLHttpRequest =
      FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;
    mockOk({
      data: {
        attributes: {
          publicUrl: 'https://cdn.test/x',
          s3Key: 'ingredients/images/ing-2',
          uploadUrl: 'https://s3.test/upload',
        },
        id: 'ing-2',
      },
    });
    mockOk({ ok: true });

    try {
      await uploadAttachment(makeApi(), new File(['x'], name, { type }));
    } finally {
      global.XMLHttpRequest = realXhr;
    }

    expect(JSON.parse(mockFetch.mock.calls[0]?.[1]?.body as string)).toEqual(
      expect.objectContaining({ category, contentType: type }),
    );
  });

  beforeEach(() => {
    mockFetch.mockReset();
    FakeXMLHttpRequest.instances = [];
    FakeXMLHttpRequest.nextStatus = 200;
    global.XMLHttpRequest =
      FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;
  });

  afterEach(() => {
    global.XMLHttpRequest = realXhr;
  });

  it('runs presign, storage upload with progress, and confirm', async () => {
    mockOk({
      data: {
        attributes: {
          publicUrl: 'https://cdn.test/image.png',
          s3Key: 'ingredients/images/ing-1',
          uploadUrl: 'https://s3.test/upload',
        },
        id: 'ing-1',
      },
    });
    mockOk({ ok: true });
    const onProgress = vi.fn();
    const file = new File(['binary'], 'image.png', { type: 'image/png' });

    const result = await uploadAttachment(makeApi(), file, onProgress);

    expect(result).toEqual({
      ingredientId: 'ing-1',
      url: 'https://cdn.test/image.png',
    });
    expect(JSON.parse(mockFetch.mock.calls[0]?.[1]?.body as string)).toEqual({
      category: 'IMAGE',
      contentType: 'image/png',
      filename: 'image.png',
      sizeBytes: 6,
    });
    expect(FakeXMLHttpRequest.instances[0]?.url).toBe('https://s3.test/upload');
    expect(onProgress).toHaveBeenCalledWith(50);
    expect(mockFetch).toHaveBeenCalledWith(
      'http://api.test/images/upload/confirm/ing-1',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('posts the file as JSON when the server takes uploads itself', async () => {
    mockOk({
      data: {
        attributes: {
          publicUrl: 'http://files.test/local/ingredients/images/ing-1',
          s3Key: 'ingredients/images/ing-1',
          uploadUrl: 'http://files.test/v1/files/upload?uploadToken=grant',
        },
        id: 'ing-1',
      },
    });
    mockOk({ ok: true });
    const onProgress = vi.fn();
    const file = new File(['binary'], 'image.png', { type: 'image/png' });

    await uploadAttachment(makeApi(), file, onProgress);

    const [request] = FakeXMLHttpRequest.instances;
    expect(request?.method).toBe('POST');
    expect(request?.url).toBe(
      'http://files.test/v1/files/upload?uploadToken=grant',
    );
    expect(JSON.parse(request?.sentBody as string)).toEqual({
      key: 'ing-1',
      source: {
        contentType: 'image/png',
        data: `data:image/png;base64,${btoa('binary')}`,
        type: 'base64',
      },
      type: 'images',
    });
    expect(onProgress).toHaveBeenCalledWith(50);
  });

  it('fails with a typed error when the storage upload rejects', async () => {
    FakeXMLHttpRequest.nextStatus = 403;
    mockOk({
      data: {
        attributes: {
          publicUrl: 'https://cdn.test/image.png',
          s3Key: 'ingredients/images/ing-1',
          uploadUrl: 'https://s3.test/upload',
        },
        id: 'ing-1',
      },
    });
    const file = new File(['binary'], 'image.png', { type: 'image/png' });

    await expect(uploadAttachment(makeApi(), file)).rejects.toThrow(
      'Request failed with status code 403',
    );
  });
});
