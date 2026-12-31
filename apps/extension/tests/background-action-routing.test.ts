import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const API = 'https://api.genfeed.ai/v1';
const REQUEST_KEY = '6f1c1b1e-1a0b-4e0f-9a3e-0c3d2f4b5a6c';
const UUID = /^[0-9a-f-]{36}$/;

type AuthTabListener = (id: number, info: object, tab: object) => Promise<void>;
type MenuListener = (info: object, tab: Partial<chrome.tabs.Tab>) => void;

const state = vi.hoisted(() => ({
  authTabUpdated: undefined as AuthTabListener | undefined,
  menuClicked: undefined as MenuListener | undefined,
  opensPanelOnClick: true,
  token: 'token' as string | null,
  workspaceBrand: 'brand-1' as string | null,
}));

vi.mock('~services/publication-capture.service', () => ({
  // The strict handler has its own spec; here it says what reached it.
  handlePublicationCaptureMessage: async (
    request: unknown,
    sender: unknown,
  ) => ({ data: { request, sender }, success: true }),
  initializePublicationCapture: () => undefined,
}));
vi.mock('~services/auth.service', () => ({
  authService: { getToken: async () => state.token },
}));
vi.mock('~services/error-tracking.service', () => ({
  captureExtensionError: () => undefined,
  initializeErrorTracking: () => undefined,
}));

// Unit boundary: identity/bootstrap reconciliation is covered by workspace.service.test.ts.
vi.mock('~services/workspace.service', async () => {
  const { authService } = await import('~services/auth.service');
  const { apiEndpoint } = await import('~services/environment.service');
  const snapshot = async () => {
    const context =
      'getAuthContext' in authService
        ? await authService.getAuthContext()
        : null;
    return {
      userId: context?.user?.id ?? 'user-1',
      organizationId: context?.organization?.id ?? 'org-1',
      brandId: state.workspaceBrand,
      brands: [{ id: 'brand-1' }],
      revision: 1,
    };
  };
  return {
    requireWorkspace: snapshot,
    assertWorkspace: (expected: { brandId: string | null }) => {
      if (expected.brandId !== state.workspaceBrand) {
        throw new Error('Your workspace changed.');
      }
    },
    loadWorkspace: snapshot,
    scopedWorkspaceRequest: async (
      path: string,
      options: RequestInit,
      expected: { organizationId: string },
    ) => {
      const token = await authService.getToken();
      const headers = new Headers(options.headers);
      headers.set('Authorization', `Bearer ${token}`);
      headers.set('x-genfeed-organization-id', expected.organizationId);
      return fetch(path.startsWith('http') ? path : `${apiEndpoint}${path}`, {
        ...options,
        headers,
      });
    },
  };
});

interface ApiCall {
  body: Record<string, unknown>;
  method: string;
  url: string;
}

/** Requests that reached the Genfeed API, in order. */
let calls: ApiCall[];
/** What each catalog action answers, by its public name. */
let actions: Record<string, () => Response>;
/** Answers every request that is not a catalog action. */
let api: (call: ApiCall) => Response | Promise<Response>;

function json(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), init);
}

/** An action the API ran but could not finish. */
function refused(error: string, code?: string): Response {
  return json({ data: code ? { code } : undefined, error, success: false });
}

function replies(...variants: string[]) {
  return () =>
    json({
      data: {
        hasBrandVoice: true,
        isReplayed: false,
        maxCharacters: 280,
        platform: 'twitter',
        tone: 'agree',
        variants,
      },
      success: true,
    });
}

/** The actions that ran, with what they were given. */
function actionsRun() {
  return calls.map(({ body, url }) => ({
    action: url.slice(`${API}/agent-tools/`.length).replace('/execute', ''),
    parameters: body.parameters,
  }));
}

const panel = {
  /** How many messages are lost while the panel is still loading. */
  coldMessages: 0,
  messages: [] as unknown[],
  openedOn: [] as Array<number | undefined>,
};
const activeTab = { id: 1, url: 'https://x.com/author/status/123' };
let currentTab: { id: number; url: string };
/** What the capture script finds on the page, and the captures it was asked for. */
let pageContent: unknown;
let pageReads: Array<{ scope: unknown; tabId: number }>;

let backgroundListener: (
  request: Record<string, unknown>,
  sender: object,
  respond: (data: unknown) => void,
) => boolean | undefined;

function storageArea(items: Record<string, unknown>) {
  return {
    get: async (key: string) => ({ [key]: items[key] }),
    remove: async (key: string) => {
      delete items[key];
    },
    set: async (added: Record<string, unknown>) => {
      Object.assign(items, added);
    },
  };
}

beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const call: ApiCall = {
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
      method: init?.method ?? 'GET',
      url: String(url),
    };
    calls.push(call);
    const action = /\/agent-tools\/([a-z_]+)\/execute$/.exec(call.url)?.[1];
    return action ? actions[action]() : api(call);
  });
  Object.assign(chrome, {
    contextMenus: {
      onClicked: {
        addListener: (listener: MenuListener) => {
          state.menuClicked = listener;
        },
      },
    },
    runtime: {
      onInstalled: { addListener: () => undefined },
      onMessage: {
        addListener: (listener: typeof backgroundListener) => {
          backgroundListener = listener;
        },
      },
      sendMessage: async (message: unknown) => {
        if (panel.coldMessages > 0) {
          panel.coldMessages -= 1;
          throw new Error(
            'Could not establish connection. Receiving end does not exist.',
          );
        }
        panel.messages.push(message);
        return { opened: true };
      },
    },
    scripting: {
      executeScript: async (script: {
        args: Array<{ scope?: unknown }>;
        target: { tabId: number };
      }) => {
        pageReads.push({
          scope: script.args[0]?.scope,
          tabId: script.target.tabId,
        });
        return [{ frameId: 0, result: pageContent }];
      },
    },
    sidePanel: {
      open: async ({ tabId }: chrome.sidePanel.OpenOptions) => {
        panel.openedOn.push(tabId);
      },
      setPanelBehavior: async (behavior: chrome.sidePanel.PanelBehavior) => {
        state.opensPanelOnClick = behavior.openPanelOnActionClick ?? false;
      },
    },
    tabs: {
      create: async () => ({ id: 4 }),
      onUpdated: {
        addListener: (listener: AuthTabListener) => {
          state.authTabUpdated = listener;
        },
      },
      query: async () => [currentTab],
    },
  });
  await import('../src/background');
});

beforeEach(() => {
  state.token = 'token';
  state.workspaceBrand = 'brand-1';
  calls = [];
  panel.coldMessages = 0;
  panel.messages = [];
  panel.openedOn = [];
  currentTab = activeTab;
  pageContent = undefined;
  pageReads = [];
  Object.assign(chrome.storage, {
    local: storageArea({}),
    session: storageArea({}),
  });
  actions = {
    generate: () =>
      json({
        data: { id: 'image-id', url: 'https://cdn.example/image.png' },
        success: true,
      }),
    generate_content: () =>
      json({ data: { content: 'Generated text' }, success: true }),
    generate_reply_variants: replies('First reply', 'Second reply'),
    refine_text: () =>
      json({
        data: {
          hasBrandVoice: true,
          isReplayed: false,
          maxCharacters: 280,
          mode: 'rewrite',
          platform: 'twitter',
          text: 'Edited text',
        },
        success: true,
      }),
  };
  api = () => json({ message: 'Not found' }, { status: 404 });
});

/** Sends one message the way Chrome does and waits for the background's answer. */
function dispatch(request: Record<string, unknown>, sender: object = {}) {
  return new Promise<unknown>((resolve, reject) => {
    // Chrome closes the answer channel unless the listener returns true.
    if (backgroundListener(request, sender, resolve) !== true)
      reject(new Error(`Nothing answers ${String(request.event)}`));
  });
}

it('finishes an auth tab refresh when the popup is closed', async () => {
  panel.coldMessages = 1;

  await expect(
    state.authTabUpdated?.(
      4,
      { status: 'complete' },
      { url: 'https://app.genfeed.ai/' },
    ),
  ).resolves.toBeUndefined();
  expect(panel.coldMessages).toBe(0);
});

it('leaves toolbar clicks available to the brand and score popup', () => {
  expect(state.opensPanelOnClick).toBe(false);
});

it('opens generated media the page hands over', async () => {
  const opened = vi.spyOn(chrome.tabs, 'create');

  expect(
    await dispatch({
      event: 'openGeneratedMedia',
      media: { url: 'https://cdn.example/reply.mp4' },
    }),
  ).toEqual({ success: true });
  expect(opened).toHaveBeenCalledWith({ url: 'https://cdn.example/reply.mp4' });
  opened.mockRestore();
});

describe('shortcuts', () => {
  it.each(['REPLY', 'REMIX'])(
    'opens %s on the clicking tab inside the click and retries a cold panel',
    async (type) => {
      panel.coldMessages = 1;

      const answered = dispatch(
        {
          event: `SHORTCUT_${type}`,
          payload: { content: 'Post', platform: 'X', url: 'https://x.com/a' },
        },
        { tab: { id: 7, url: 'https://x.com/a', windowId: 3 } },
      );
      // Chrome only opens the panel while the click is still being handled.
      expect(panel.openedOn).toEqual([7]);

      expect(await answered).toEqual({ success: true });
      expect(panel.messages).toEqual([
        {
          payload: expect.objectContaining({
            content: 'Post',
            platform: 'X',
            type,
            url: 'https://x.com/a',
          }),
          type: 'OPEN_MODE',
          windowId: 3,
        },
      ]);
    },
  );

  it('opens the side panel on the settings tab for the provider settings', async () => {
    expect(await dispatch({ event: 'openProviderSettings' })).toEqual({
      success: true,
    });
    expect(panel.openedOn).toEqual([1]);
    expect(panel.messages).toEqual([
      {
        payload: expect.objectContaining({ type: 'SETTINGS' }),
        type: 'OPEN_MODE',
      },
    ]);
  });

  it('routes legacy bookmark capture into the review flow, saving nothing', async () => {
    const result = await dispatch({
      data: {
        brandId: 'brand-1',
        content: 'A passage',
        url: 'https://x.com/author/status/456',
      },
      event: 'saveBookmark',
    });

    expect(result).toEqual({ success: true });
    expect(panel.openedOn).toEqual([1]);
    expect(panel.messages).toEqual([
      {
        payload: expect.objectContaining({
          captureMode: 'selection',
          content: 'A passage',
          type: 'IDEA',
          url: 'https://x.com/author/status/456',
        }),
        type: 'OPEN_MODE',
      },
    ]);
    expect(calls).toEqual([]);
  });
});

describe('text actions', () => {
  const refine = {
    event: 'refineText',
    mode: 'rewrite',
    platform: 'twitter',
    requestKey: REQUEST_KEY,
    text: 'Original draft',
  };

  it('writes a post for autoModel with one content action', async () => {
    expect(await dispatch({ content: 'Original', event: 'autoModel' })).toEqual(
      { processed: true, result: 'Generated text', success: true },
    );
    expect(actionsRun()).toEqual([
      {
        action: 'generate_content',
        parameters: {
          brandId: 'brand-1',
          platform: 'twitter',
          topic: 'Original',
          type: 'post',
        },
      },
    ]);
  });

  it('no longer answers the removed improvePost event', async () => {
    await expect(
      dispatch({ event: 'improvePost', postContent: 'Original' }),
    ).rejects.toThrow('Nothing answers improvePost');
    expect(calls).toEqual([]);
  });

  it.each(['proofread', 'rewrite'])(
    'runs the %s action once with the request key and returns its text',
    async (mode) => {
      expect(await dispatch({ ...refine, mode })).toEqual({
        result: expect.objectContaining({ text: 'Edited text' }),
        success: true,
      });
      expect(actionsRun()).toEqual([
        {
          action: 'refine_text',
          parameters: {
            brandId: 'brand-1',
            mode,
            platform: 'twitter',
            requestKey: REQUEST_KEY,
            text: 'Original draft',
          },
        },
      ]);
    },
  );

  it.each([
    ['an unknown mode', { mode: 'summarize' }],
    ['a blank draft', { text: '  ' }],
    ['a missing request key', { requestKey: undefined }],
  ])('rejects %s before any request', async (_label, patch) => {
    expect(await dispatch({ ...refine, ...patch })).toEqual({
      error: 'Select the text to edit first.',
      success: false,
    });
    expect(calls).toEqual([]);
  });

  it('requires a signed-in user', async () => {
    state.token = null;

    expect(await dispatch(refine)).toEqual({
      error: 'Not authenticated',
      success: false,
    });
    expect(calls).toEqual([]);
  });

  it('shows why the action failed and does not try it again', async () => {
    actions.refine_text = () => refused('Insufficient credits');

    expect(await dispatch(refine)).toEqual({
      error: 'Insufficient credits',
      success: false,
    });
    expect(actionsRun().map(({ action }) => action)).toEqual(['refine_text']);
  });
});

describe('reply options', () => {
  const request = {
    event: 'generateReplyVariants',
    platform: 'reddit',
    postAuthor: 'u/ada',
    postContent: 'We just launched.',
    requestKey: REQUEST_KEY,
    tone: 'challenge',
    variants: 4,
  };
  const onX = {
    platform: 'twitter',
    postAuthor: '@ada',
    postContent: 'We just launched.',
    postId: '1',
    url: 'https://x.com/ada/status/1',
  };
  const oneAddValueReply = {
    action: 'generate_reply_variants',
    parameters: {
      brandId: 'brand-1',
      platform: 'twitter',
      postAuthor: '@ada',
      postContent: 'We just launched.',
      requestKey: expect.stringMatching(UUID),
      tone: 'add-value',
      variants: 1,
    },
  };

  it('runs the action once with the source post and tone', async () => {
    expect(await dispatch(request)).toEqual({
      result: expect.objectContaining({
        variants: ['First reply', 'Second reply'],
      }),
      success: true,
    });
    const { event: _event, ...parameters } = request;
    expect(actionsRun()).toEqual([
      {
        action: 'generate_reply_variants',
        parameters: { ...parameters, brandId: 'brand-1' },
      },
    ]);
  });

  it.each([
    ['a blank post', { postContent: ' ' }],
    ['an unknown tone', { tone: 'friendly' }],
    ['a missing tone', { tone: undefined }],
    ['a missing platform', { platform: undefined }],
    ['a missing request key', { requestKey: undefined }],
  ])('rejects %s before any request', async (_label, patch) => {
    expect(await dispatch({ ...request, ...patch })).toEqual({
      error: 'Open a post to reply to first.',
      success: false,
    });
    expect(calls).toEqual([]);
  });

  it('requires a signed-in user', async () => {
    state.token = null;

    expect(await dispatch(request)).toEqual({
      error: 'Not authenticated',
      success: false,
    });
    expect(calls).toEqual([]);
  });

  it('answers the single-click reply button with one add-value reply and a fresh key', async () => {
    actions.generate_reply_variants = replies('Only reply');

    expect(await dispatch({ ...onX, event: 'generateReply' })).toEqual({
      reply: 'Only reply',
      success: true,
      variants: ['Only reply'],
    });
    expect(actionsRun()).toEqual([oneAddValueReply]);
  });

  it.each([
    [
      'generateReplyWithMedia',
      { mediaType: 'image' },
      `${API}/images`,
      'Image generation failed, reply generated without media',
    ],
    [
      'generateReplyWithVideo',
      { duration: 5 },
      `${API}/videos`,
      'Video creation failed, reply generated without media',
    ],
  ])(
    'keeps the reply text of %s when its media cannot be made',
    async (event, extra, mediaUrl, error) => {
      actions.generate_reply_variants = replies('Reply text');

      expect(await dispatch({ ...onX, ...extra, event })).toEqual({
        error,
        reply: 'Reply text',
        success: true,
      });
      expect(actionsRun()[0]).toEqual(oneAddValueReply);
      expect(calls.slice(1).map(({ method, url }) => [method, url])).toEqual([
        ['POST', mediaUrl],
      ]);
    },
  );

  describe('waiting for the generated image', () => {
    const mediaRequest = {
      ...onX,
      event: 'generateReplyWithMedia',
      mediaType: 'image',
    };
    const withoutImage = {
      error: 'Could not fetch image, reply generated without media',
      reply: 'Reply with image',
      success: true,
    };
    const withImage = {
      mediaDataUrl: `data:image/png;base64,${btoa('png-bytes')}`,
      mediaType: 'image/png',
      reply: 'Reply with image',
      success: true,
    };

    /** jsdom's FileReader reads only jsdom's own Blob. */
    function png(): Response {
      return Object.assign(new Response(null), {
        blob: async () => new Blob(['png-bytes'], { type: 'image/png' }),
      });
    }

    /** The image exists from its `readyOn`th download on. */
    function imageReadyOn(readyOn: number, onDownload?: () => void) {
      let downloads = 0;
      api = ({ method }) => {
        if (method === 'POST') return json({ data: { id: 'img-1' } });
        downloads += 1;
        onDownload?.();
        return downloads >= readyOn
          ? png()
          : new Response(null, { status: 404 });
      };
    }

    async function dispatchAndWait(ms: number) {
      vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
      try {
        let answer: unknown;
        void dispatch(mediaRequest).then((data) => {
          answer = data;
        });
        await vi.advanceTimersByTimeAsync(ms);
        await vi.waitFor(() => expect(answer).toBeDefined());
        return answer;
      } finally {
        vi.useRealTimers();
      }
    }

    beforeEach(() => {
      actions.generate_reply_variants = replies('Reply with image');
    });

    it('returns an image that is ready at once, made with the reply image model', async () => {
      imageReadyOn(1);

      expect(await dispatchAndWait(0)).toEqual(withImage);
      expect(calls[1].body).toMatchObject({
        model: 'google/nano-banana-2-lite',
        text: expect.stringContaining('Reply with image'),
      });
    });

    it('returns an image that becomes ready after a few tries', async () => {
      imageReadyOn(3);

      expect(await dispatchAndWait(1000)).toEqual(withImage);
    });

    it('returns no image when the workspace changes while it is fetched', async () => {
      imageReadyOn(1, () => {
        state.workspaceBrand = 'brand-2';
      });

      expect(await dispatchAndWait(5000)).toEqual(withoutImage);
    });

    it('returns the reply alone when the image is never ready', async () => {
      imageReadyOn(Number.POSITIVE_INFINITY);

      expect(await dispatchAndWait(5000)).toEqual(withoutImage);
    });
  });
});

describe('local fallback', () => {
  const refine = {
    event: 'refineText',
    mode: 'rewrite',
    platform: 'twitter',
    requestKey: REQUEST_KEY,
    text: 'Teh launch is live',
  };
  const reply = {
    platform: 'twitter',
    postAuthor: '@ada',
    postContent: 'We just launched.',
    postId: '1',
    url: 'https://x.com/ada/status/1',
  };
  const localResults: Record<string, object> = {
    generate_reply_variants: {
      hasBrandVoice: false,
      isReplayed: false,
      maxCharacters: 280,
      platform: 'twitter',
      tone: 'add-value',
      variants: ['A local reply'],
    },
    refine_text: {
      hasBrandVoice: false,
      isReplayed: false,
      maxCharacters: 280,
      mode: 'rewrite',
      platform: 'twitter',
      text: 'The launch is live',
    },
  };
  let isHostInstalled: boolean;
  /** The actions the program on this computer was asked to run. */
  let ranLocally: string[];

  beforeEach(() => {
    isHostInstalled = true;
    ranLocally = [];
    Object.assign(chrome.runtime, {
      sendNativeMessage: async (
        _host: string,
        request: { action: { action: string }; requestId: string },
      ) => {
        if (!isHostInstalled)
          throw new Error('Specified native messaging host not found.');
        const { action } = request.action;
        ranLocally.push(action);
        return {
          action,
          providerId: 'claude-cli',
          requestId: request.requestId,
          result: localResults[action],
          type: 'generated',
          version: 1,
        };
      },
    });
    Object.assign(chrome.storage, {
      local: storageArea({
        'genfeed-settings': { localFallbackProviderId: 'claude-cli' },
      }),
    });
    api = () =>
      json({ message: 'brand_identity_unavailable' }, { status: 409 });
  });

  it('answers a confirmed credit-limit failure through the host, and says so', async () => {
    actions.refine_text = () =>
      refused(
        'Not enough credits to generate content.',
        'insufficient_credits',
      );

    expect(await dispatch(refine)).toMatchObject({
      result: { text: 'The launch is live' },
      routing: {
        hasBrandVoice: false,
        notice: expect.stringContaining('written locally with Claude Code'),
        providerId: 'claude-cli',
        reason: 'credit_limit',
        voiceSource: 'none',
      },
      success: true,
    });
    expect(ranLocally).toEqual(['refine_text']);
  });

  it('keeps the request and the recovery when the host is missing, and retries the host only', async () => {
    actions.refine_text = () =>
      refused('The text provider is unavailable.', 'provider_unavailable');
    isHostInstalled = false;

    expect(await dispatch(refine)).toMatchObject({
      error: expect.stringContaining('gf host install'),
      recovery: {
        canOpenProviderSettings: true,
        canRetry: true,
        kind: 'host_unreachable',
        retryTarget: 'local',
      },
      success: false,
    });

    isHostInstalled = true;
    calls = [];
    expect(await dispatch({ ...refine, retry: true })).toMatchObject({
      result: { text: 'The launch is live' },
      routing: { reason: 'service_unavailable' },
      success: true,
    });
    expect(calls.filter(({ url }) => url.includes('/agent-tools/'))).toEqual(
      [],
    );
  });

  it('never falls back after an authorization failure', async () => {
    actions.refine_text = () => json({ message: 'Forbidden' }, { status: 403 });

    expect(await dispatch(refine)).toEqual({
      error: 'Forbidden',
      success: false,
    });
    expect(ranLocally).toEqual([]);
  });

  it('answers the single-click reply through the host with the key the page sent', async () => {
    actions.generate_reply_variants = () =>
      json({ message: 'Slow down' }, { status: 429 });

    expect(
      await dispatch({
        ...reply,
        event: 'generateReply',
        requestKey: REQUEST_KEY,
      }),
    ).toMatchObject({
      reply: 'A local reply',
      routing: { reason: 'quota_exceeded' },
      success: true,
    });
    expect(calls[0].body.parameters).toMatchObject({
      requestKey: REQUEST_KEY,
      variants: 1,
    });
  });

  it('keeps media replies on Genfeed cloud only', async () => {
    actions.generate_reply_variants = () =>
      json({ message: 'Slow down' }, { status: 429 });

    expect(
      await dispatch({
        ...reply,
        event: 'generateReplyWithMedia',
        mediaType: 'image',
      }),
    ).toEqual({ error: 'Slow down', success: false });
    expect(ranLocally).toEqual([]);
  });
});

describe('image generation', () => {
  it.each([
    [
      'generatePostImage',
      { imageUrl: 'https://cdn.example/image.png', success: true },
    ],
    [
      'generateImage',
      {
        imageUrl: 'https://cdn.example/image.png',
        ingredientId: 'image-id',
        success: true,
      },
    ],
  ])('makes the image of %s with one image action', async (event, answer) => {
    expect(
      await dispatch({ event, postContent: 'Artwork', prompt: 'Artwork' }),
    ).toEqual(answer);
    expect(actionsRun()).toEqual([
      { action: 'generate', parameters: { prompt: 'Artwork', type: 'image' } },
    ]);
  });
});

describe('imported sources', () => {
  const xCapture = {
    author: 'Author',
    authorHandle: 'author',
    canonicalUrl: 'https://x.com/author/status/123',
    externalIdentity: '123',
    host: 'x',
    isSelection: false,
    media: [],
    scope: 'page',
    text: 'Original post',
    title: 'Original post',
    typeHints: [],
    url: 'https://x.com/author/status/123',
  };

  function sourceResource(deduplicated: boolean) {
    return {
      data: {
        id: 'csource00000001',
        type: 'imported-source',
        attributes: {
          brandId: 'cbrand000000001',
          createdAt: '2026-10-12T00:00:00.000Z',
          deduplicated,
          identityDigest: 'a'.repeat(64),
          recordVersion: 1,
          snapshot: {
            authorDisplayName: 'Author',
            authorHandle: 'author',
            canonicalUrl: 'https://x.com/author/status/123',
            capturedAt: '2026-10-12T00:00:00.000Z',
            capturedText: 'Original post',
            captureSurface: 'extension',
            contentBasis: 'visible_page',
            evidenceAuthority: 'client_reported',
            externalIdentity: '123',
            host: 'x.com',
            kind: 'social',
            provenance: 'imported',
            title: 'Original post',
          },
          updatedAt: '2026-10-12T00:00:00.000Z',
        },
      },
    };
  }

  const pageRequests = () => calls.map(({ method, url }) => [method, url]);

  it('saves a post for the selected brand and does nothing else with it', async () => {
    state.workspaceBrand = 'cbrand000000001';
    api = () => json(sourceResource(false));

    expect(
      await dispatch({
        brandId: 'cbrand000000001',
        event: 'importedSourceSave',
        raw: xCapture,
      }),
    ).toMatchObject({
      data: { deduplicated: false, source: { id: 'csource00000001' } },
      success: true,
    });
    expect(pageRequests()).toEqual([
      ['POST', `${API}/brands/cbrand000000001/imported-sources`],
    ]);
    expect(calls[0].body.snapshot).toMatchObject({
      authorHandle: 'author',
      canonicalUrl: 'https://x.com/author/status/123',
      contentBasis: 'visible_page',
      externalIdentity: '123',
      kind: 'social',
    });
  });

  it('opens the panel for a save started on the page and reports an existing source honestly', async () => {
    api = () => json(sourceResource(true));

    expect(
      await dispatch(
        { brandId: 'brand-1', event: 'importedSourceSave', raw: xCapture },
        { tab: { id: 7 } },
      ),
    ).toMatchObject({ data: { deduplicated: true }, success: true });
    expect(panel.openedOn).toEqual([7]);
  });

  it('does not save a malformed capture', async () => {
    expect(
      await dispatch({
        brandId: 'brand-1',
        event: 'importedSourceSave',
        raw: { text: 'No URL', title: 'Broken' },
      }),
    ).toMatchObject({
      error: expect.stringMatching(/Capture a page/),
      success: false,
    });
    expect(calls).toEqual([]);
  });

  it('asks for a brand instead of saving into another brand', async () => {
    state.workspaceBrand = null;

    expect(
      await dispatch({ event: 'importedSourceSave', raw: xCapture }),
    ).toMatchObject({
      error: expect.stringMatching(/Select a brand/),
      success: false,
    });
    expect(calls).toEqual([]);
  });

  it('offers the explicit recapture of a deleted source instead of recreating it', async () => {
    api = () =>
      json(
        {
          code: 'IMPORTED_SOURCE_DELETED',
          deletedIngredientId: 'cdeleted0000001',
          message: 'Source was deleted. Use its explicit recapture route.',
        },
        { status: 409 },
      );

    expect(
      await dispatch({
        brandId: 'brand-1',
        event: 'importedSourceSave',
        raw: xCapture,
      }),
    ).toMatchObject({
      code: 'IMPORTED_SOURCE_DELETED',
      deletedSourceId: 'cdeleted0000001',
      success: false,
    });
    expect(pageRequests()).toEqual([
      ['POST', `${API}/brands/brand-1/imported-sources`],
    ]);
  });

  it('captures the active tab on request and returns it for review, saving nothing', async () => {
    pageContent = xCapture;

    expect(
      await dispatch({
        capture: { pageUrl: activeTab.url, scope: 'page' },
        event: 'importedSourceCapture',
      }),
    ).toMatchObject({ data: { host: 'x' }, success: true });
    expect(pageReads).toEqual([{ scope: 'page', tabId: 1 }]);
    expect(calls).toEqual([]);
  });

  it('refuses to capture a different page than the one the user chose', async () => {
    pageContent = xCapture;

    expect(
      await dispatch({
        capture: { pageUrl: 'https://x.com/other/status/9', scope: 'page' },
        event: 'importedSourceCapture',
      }),
    ).toMatchObject({
      error: expect.stringMatching(/active page changed/),
      success: false,
    });
    expect(pageReads).toEqual([]);
  });

  it('says so when the page does not allow capture', async () => {
    expect(
      await dispatch({
        capture: { scope: 'page' },
        event: 'importedSourceCapture',
      }),
    ).toMatchObject({
      error: expect.stringMatching(/does not allow capture/),
      success: false,
    });
  });

  it('opens a source review for a right-clicked image without saving it', async () => {
    state.menuClicked?.(
      {
        editable: false,
        mediaType: 'image',
        menuItemId: 'genfeed-source',
        pageUrl: 'https://blog.example.com/a',
        srcUrl: 'https://cdn.example.com/photo.jpg',
      },
      { id: 5, url: 'https://blog.example.com/a' },
    );

    await vi.waitFor(() =>
      expect(panel.messages).toEqual([
        {
          payload: expect.objectContaining({
            sourceCapture: {
              mediaKind: 'image',
              pageUrl: 'https://blog.example.com/a',
              scope: 'media',
              targetUrl: 'https://cdn.example.com/photo.jpg',
            },
            type: 'SOURCE',
          }),
          type: 'OPEN_MODE',
        },
      ]),
    );
    expect(panel.openedOn).toEqual([5]);
    expect(calls).toEqual([]);
  });

  it('does not capture a different active page under the original source URL', async () => {
    currentTab = { id: 2, url: 'https://private.example/account' };
    pageContent = { text: 'Private account' };

    expect(
      await dispatch({
        event: 'captureSnapshot',
        mode: 'page',
        url: activeTab.url,
      }),
    ).toEqual({
      error:
        'The active page changed. Return to the source page or save its link.',
      success: false,
    });
    expect(pageReads).toEqual([]);
  });
});

describe('agent turns', () => {
  function finalized(
    runId: string,
    sequence: number,
    content: string,
    messageId?: string,
  ) {
    return {
      payload: { content, messageId, metadata: {} },
      runId,
      sequence,
      type: 'assistant.finalized',
    };
  }

  it('walks every stored event page without waiting between them', async () => {
    const pageSizes: Array<string | null> = [];
    api = ({ url }) => {
      if (url.endsWith('/turns')) return json({ executionId: 'run-1' });
      const query = new URL(url).searchParams;
      pageSizes.push(query.get('limit'));
      const isFirstPage = query.get('afterSequence') === '0';
      return json(
        [
          isFirstPage
            ? { payload: {}, runId: 'run-1', sequence: 1, type: 'work.started' }
            : finalized('run-1', 2, 'Done', 'message-1'),
        ],
        { headers: { 'x-has-more': String(isFirstPage) } },
      );
    };

    let answer: unknown;
    void dispatch({
      event: 'chatSendMessage',
      payload: { content: 'Hello', threadId: 'thread-1' },
    }).then((data) => {
      answer = data;
    });

    // `waitFor` gives up well before the poll interval would elapse.
    await vi.waitFor(() =>
      expect(answer).toMatchObject({
        message: { content: 'Done', id: 'message-1' },
        success: true,
      }),
    );
    expect(pageSizes).toEqual(['500', '500']);
  });

  it('returns the answer to this turn, not an older one', async () => {
    state.workspaceBrand = 'brand';
    api = ({ url }) =>
      url.endsWith('/turns')
        ? json({ executionId: 'run-id', status: 'queued' })
        : json([
            finalized('old-run', 1, 'Old answer'),
            finalized('run-id', 2, 'Assistant answer'),
          ]);

    expect(
      await dispatch({
        event: 'chatSendMessage',
        payload: { brandId: 'brand', content: 'Hello', threadId: 'thread' },
      }),
    ).toMatchObject({ message: { content: 'Assistant answer' } });
    expect(calls[0]).toMatchObject({
      body: { clientRequestId: expect.any(String), content: 'Hello' },
      method: 'POST',
      url: `${API}/agent/threads/thread/turns`,
    });
  });

  it('forwards the Library assets chosen for the turn', async () => {
    const reference = {
      brandId: 'brand-1',
      kind: 'ingredient',
      organizationId: 'org-1',
      recordId: 'image-1',
      serializer: 'ingredient',
    };
    api = ({ url }) =>
      url.endsWith('/turns')
        ? json({ executionId: 'run-1' })
        : json([finalized('run-1', 1, 'Done')]);

    expect(
      await dispatch({
        event: 'chatSendMessage',
        payload: {
          artifactReferences: [reference],
          brandId: 'brand-1',
          content: 'Use this artwork',
          threadId: 'thread-1',
        },
      }),
    ).toMatchObject({ success: true });
    expect(calls[0].body).toMatchObject({
      artifactReferences: [reference],
      brandId: 'brand-1',
      content: 'Use this artwork',
    });
  });
});

describe('publication capture', () => {
  it.each([
    'publicationCaptureContext',
    'publicationCaptureReplyIntent',
    'publicationCaptureReplyIntentCancel',
  ])(
    'answers %s from the strict handler, for the page that sent it',
    async (event) => {
      const sender = {
        frameId: 0,
        id: 'test',
        tab: { id: 1 },
        url: 'https://x.com/home',
      };

      expect(await dispatch({ event }, sender)).toEqual({
        data: { request: { event }, sender },
        success: true,
      });
      expect(calls).toEqual([]);
    },
  );
});
