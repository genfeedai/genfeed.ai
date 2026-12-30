// @vitest-environment jsdom

import type {
  AgentUiAction,
  AgentVersionTile,
} from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { toSeparateToolResult } from '@mcp/services/separate-tool-result.util';
import { cardResource } from '@mcp/ui/card-app';
import { buildCardView, withApprovalCard } from '@mcp/ui/card-data';
import { SEPARATE_TOOLS_META_KEY } from '@mcp/ui/card-tool-calls';

function hostCalls(method: string) {
  return vi
    .mocked(window.parent.postMessage)
    .mock.calls.map(
      ([data]) => data as { id?: number; method?: string; params?: unknown },
    )
    .filter((data) => data.method === method);
}

function reply(id: number | undefined, outcome: unknown, isError = false) {
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      data: { jsonrpc: '2.0', id, [isError ? 'error' : 'result']: outcome },
    }),
  );
}

function message(
  method: string,
  params: unknown,
  source: Window = window.parent,
) {
  window.dispatchEvent(
    new MessageEvent('message', {
      data: { jsonrpc: '2.0', method, params },
      source,
    }),
  );
}

function result(name: string, data: unknown) {
  message('ui/notifications/tool-result', {
    structuredContent: { genfeedCards: buildCardView(name, data) },
  });
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
    () => undefined,
  );
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(
    () => undefined,
  );
  const html = cardResource().text;
  document.documentElement.innerHTML = html.replace(
    /<script>[\s\S]*?<\/script>/g,
    '',
  );
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  if (!script) throw new Error('Missing widget script');
  // Execute the exact script delivered by resources/read, not a duplicate renderer.
  new Function(script)();
});

afterEach(() => {
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      data: { jsonrpc: '2.0', method: 'ui/resource-teardown', id: 900 },
    }),
  );
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows a meaningful loading card immediately and while waiting for the tool result', () => {
  expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(document.querySelector('[data-slot="skeleton"]')).not.toBeNull();
  expect(document.body.textContent).toContain('Waiting for the tool result');
  expect(document.body.textContent).not.toContain('%');
  message('ui/notifications/tool-input', { arguments: { type: 'video' } });
  expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  result('generate', {
    id: 'job-loading',
    category: 'VIDEO',
    status: 'QUEUED',
    stage: 'Waiting for a worker',
  });
  expect(document.body.textContent).toContain('Waiting for a worker');
  expect(document.body.textContent).toContain('Queued');
  // No reported progress yet: the video frame starts its estimate at 0%.
  expect(
    document.querySelector('[data-slot="generation-placeholder"]'),
  ).not.toBeNull();
  expect(
    document
      .querySelector('[role="progressbar"]')
      ?.getAttribute('aria-valuenow'),
  ).toBe('0');
});

describe('generation summary', () => {
  function showOptions(
    samples: unknown[] = [],
    modelKey = 'fal/kling/v4.5-preview/text-to-video',
  ) {
    message('ui/notifications/tool-result', {
      structuredContent: {
        genfeedCards: buildCardView(
          'get_generation_options',
          {
            cost: {
              balance: 678.87,
              estimate: {
                credits: 148,
                modelKey,
                status: 'estimated',
              },
            },
            models: [
              {
                key: 'fal/kling/v4.5-preview/text-to-video',
                label: 'Kling 4.5 Preview',
                type: 'video',
              },
              { key: 'google/veo-3', label: 'Veo 3', type: 'video' },
              { key: 'kwaivgi/kling-v4.0', label: 'Kling 4.0', type: 'video' },
            ],
            samples,
          },
          [],
          { aspectRatio: '16:9', duration: 5, type: 'video' },
        ),
      },
    });
  }
  const stage = () =>
    document.querySelector('[data-testid="generation-stage"]');

  it('plays an example the model made, with its maker beside it', () => {
    showOptions([
      { id: 's1', kind: 'video', url: 'https://cdn.genfeed.ai/s1.mp4' },
    ]);
    expect(stage()?.querySelector('video')).not.toBeNull();
    expect(stage()?.textContent).toContain('Example');
    expect(document.body.textContent).toContain('Kling 4.5 Preview');
    expect(document.body.textContent).not.toContain('Read-only');
  });

  it('holds the frame with the cover, never called an example', async () => {
    showOptions([
      { id: 's1', kind: 'video', url: 'https://elsewhere.test/s1.mp4' },
    ]);
    expect(stage()?.querySelector('video')).toBeNull();
    const cover = stage()?.querySelector('img');
    expect(cover?.getAttribute('src')).toBe(
      'https://cdn.genfeed.ai/assets/models/fal-kling-v4-5-preview-text-to-video.webp',
    );
    expect(stage()?.textContent).not.toContain('Example');

    cover?.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(0);
    expect(stage()?.querySelector('img')).toBeNull();
    expect(stage()?.querySelector('svg')).not.toBeNull();

    // Another model in the same card still gets to try its own cover.
    showOptions([], 'kwaivgi/kling-v4.0');
    await vi.advanceTimersByTimeAsync(50);
    expect(stage()?.querySelector('img')?.getAttribute('src')).toBe(
      'https://cdn.genfeed.ai/assets/models/kwaivgi-kling-v4-0.webp',
    );
  });

  it('asks for the picked model in the conversation', async () => {
    showOptions();
    const button = (name: string) =>
      [...document.querySelectorAll('button')].find(
        (item) =>
          item.textContent === name || item.getAttribute('aria-label') === name,
      );
    button('Change model')?.click();
    await vi.advanceTimersByTimeAsync(0);
    button('Use Veo 3')?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.stringify(hostCalls('ui/message'))).toContain(
      'Use Veo 3 (google/veo-3) for this video',
    );
  });
});

describe('brief action feedback', () => {
  function showBrief(id = 'brief-example') {
    message('ui/notifications/tool-result', {
      structuredContent: {
        genfeedCards: buildCardView('propose_brief', {}, [
          {
            briefId: id,
            brandRules: [],
            id,
            format: 'video',
            hook: 'A hook',
            scenes: [],
            title: 'Brief',
            type: 'brief_card',
            versionCount: 1,
          },
        ]),
      },
    });
  }
  function buttons() {
    return [
      ...document.querySelectorAll<HTMLButtonElement>('.content-card button'),
    ];
  }
  /** The bar's arrow: the one control that sends the request. */
  function send() {
    return document.querySelector<HTMLButtonElement>(
      '.content-card button[aria-label="Generate one"]',
    );
  }

  it('locks all choices immediately and after acceptance, including repeated result delivery', async () => {
    showBrief();
    send()?.click();
    send()?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(buttons().every((button) => button.disabled)).toBe(true);
    expect(document.body.textContent).toContain('Sending');
    reply(hostCalls('ui/message')[0]?.id, {});
    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.textContent).toContain('Accepted');
    expect(buttons().every((button) => button.disabled)).toBe(true);
    showBrief();
    send()?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(buttons().every((button) => button.disabled)).toBe(true);
    expect(hostCalls('ui/message')).toHaveLength(1);
    showBrief('another-brief');
    expect(buttons().every((button) => !button.disabled)).toBe(true);
  });

  it.each(['rpc', 'tool'])(
    'offers an explicit retry only after a genuine %s refusal',
    async (failure) => {
      showBrief();
      send()?.click();
      await vi.advanceTimersByTimeAsync(0);
      reply(
        hostCalls('ui/message')[0]?.id,
        failure === 'rpc'
          ? { code: -32603, message: 'Refused' }
          : { isError: true },
        failure === 'rpc',
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        'Request was not accepted',
      );
      expect(send()?.disabled).toBe(false);
      send()?.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(hostCalls('ui/message')).toHaveLength(2);
      reply(hostCalls('ui/message')[1]?.id, {});
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(50);
      expect(document.body.textContent).toContain('Accepted');
      expect(document.querySelector('[role="alert"]')).toBeNull();
    },
  );

  it('keeps an unacknowledged request locked instead of offering a duplicate render', async () => {
    showBrief();
    send()?.click();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10001);
    expect(document.body.textContent).toContain('Check the conversation');
    expect(buttons().every((button) => button.disabled)).toBe(true);
    send()?.click();
    expect(hostCalls('ui/message')).toHaveLength(1);
  });

  it('restores accepted choices after the widget reloads when the host persists state', async () => {
    let widgetState: unknown = { unrelated: 'keep' };
    vi.stubGlobal('openai', {
      get widgetState() {
        return widgetState;
      },
      setWidgetState(value: unknown) {
        widgetState = value;
      },
    });
    showBrief();
    send()?.click();
    await vi.advanceTimersByTimeAsync(0);
    reply(hostCalls('ui/message')[0]?.id, {});
    await vi.advanceTimersByTimeAsync(0);
    message('ui/resource-teardown', {});
    const script = cardResource().text.match(
      /<script>([\s\S]*?)<\/script>/,
    )?.[1];
    if (!script) throw new Error('Missing widget script');
    new Function(script)();
    showBrief();
    expect(document.body.textContent).toContain('Accepted');
    expect(buttons().every((button) => button.disabled)).toBe(true);
    expect(widgetState).toMatchObject({ unrelated: 'keep' });
  });
});

describe('brief as a prompt bar', () => {
  function showBar(
    models: { label: string; value: string }[] = [],
    meta: Record<string, unknown> = {},
  ) {
    const view = buildCardView('propose_brief', {}, [
      {
        aspect: '9:16',
        brandRules: [],
        briefId: 'brief_ab12',
        format: 'video',
        hook: 'Stop scrolling',
        id: 'brief-brief_ab12',
        kitRevision: 7,
        lengthSeconds: 9,
        scenes: [{ description: 'A walk', id: 's1', title: 'Open' }],
        title: 'Brief',
        type: 'brief_card',
        versionCount: 3,
      },
    ]);
    const first = view?.cards[0];
    message('ui/notifications/tool-result', {
      structuredContent: {
        genfeedCards: {
          ...view,
          cards: first
            ? [{ ...first, composer: { ...first.composer, models } }]
            : [],
        },
      },
      _meta: meta,
    });
  }
  const arrow = () =>
    document.querySelector<HTMLButtonElement>(
      '.content-card button[aria-label^="Generate"]',
    );
  const chip = (name: string) =>
    document.querySelector<HTMLElement>(
      `[role="combobox"][aria-label="${name}"]`,
    );

  it('shows the prepared prompt and the chips the web prompt bar has', () => {
    showBar([{ label: 'Kling 3.0 Pro', value: 'kling-3-pro' }]);
    expect(document.body.textContent).toContain('Hook: Stop scrolling');
    expect(document.body.textContent).toContain('Open A walk');
    for (const name of ['Model', 'Aspect ratio', 'Length', 'Versions']) {
      expect(chip(name)).not.toBeNull();
    }
    expect(arrow()?.getAttribute('aria-label')).toBe('Generate versions (3)');
  });

  it('leaves the model chip off when no model list came with the brief', () => {
    showBar();
    expect(chip('Model')).toBeNull();
    expect(chip('Versions')).not.toBeNull();
  });

  /** Opens a chip and picks an option, the way a pointer does. */
  async function pick(name: string, option: string) {
    const trigger = chip(name);
    if (!trigger) throw new Error(`No ${name} chip`);
    trigger.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        pointerType: 'mouse',
      }),
    );
    await vi.advanceTimersByTimeAsync(50);
    const item = [
      ...document.querySelectorAll<HTMLElement>('[role="option"]'),
    ].find((node) => node.textContent === option);
    if (!item) throw new Error(`No ${option} option`);
    item.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        button: 0,
        pointerType: 'mouse',
      }),
    );
    item.click();
    await vi.advanceTimersByTimeAsync(50);
  }

  it('stages a change without sending, then sends it with the arrow', async () => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.releasePointerCapture = () => undefined;
    Element.prototype.scrollIntoView = () => undefined;
    showBar([{ label: 'Kling 3.0 Pro', value: 'kling-3-pro' }]);
    await pick('Model', 'Kling 3.0 Pro');
    await pick('Versions', '1 version');
    expect(hostCalls('ui/message')).toHaveLength(0);
    expect(arrow()?.getAttribute('aria-label')).toBe('Generate one');
    arrow()?.click();
    await vi.advanceTimersByTimeAsync(0);
    const prompt = JSON.stringify(hostCalls('ui/message')[0]?.params);
    expect(prompt).toContain('Generate one version of brief brief_ab12');
    expect(prompt).toContain('use model kling-3-pro for every version');
  });

  it('says what to reply, with the staged changes, where a card cannot send', async () => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.releasePointerCapture = () => undefined;
    Element.prototype.scrollIntoView = () => undefined;
    showBar([{ label: 'Kling 3.0 Pro', value: 'kling-3-pro' }], {
      [SEPARATE_TOOLS_META_KEY]: true,
    });
    await vi.advanceTimersByTimeAsync(0);
    const hint = () =>
      document.querySelector('[data-testid="reply-hint"]')?.textContent;
    expect(arrow()).toBeNull();
    expect(hint()).toContain('“Yes, make 3 versions with Genfeed”');
    await pick('Model', 'Kling 3.0 Pro');
    await pick('Aspect ratio', '16:9');
    await pick('Versions', '1 version');
    expect(hint()).toContain(
      '“Yes, make one version with Genfeed, in 16:9, using Kling 3.0 Pro”',
    );
    expect(hostCalls('ui/message')).toHaveLength(0);
  });

  it('sends the request only when the arrow is pressed, and only once', async () => {
    showBar();
    await vi.advanceTimersByTimeAsync(0);
    expect(hostCalls('ui/message')).toHaveLength(0);
    arrow()?.click();
    arrow()?.click();
    await vi.advanceTimersByTimeAsync(0);
    const sent = hostCalls('ui/message');
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]?.params)).toContain(
      'Generate 3 versions of brief brief_ab12 exactly as shown.',
    );
    expect(JSON.stringify(sent[0]?.params)).not.toContain('The only changes');
    expect(arrow()?.disabled).toBe(true);
  });
});

it('initializes the standard bridge and accepts host theme', async () => {
  expect(window.parent.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ method: 'ui/initialize' }),
    '*',
  );
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      data: {
        jsonrpc: '2.0',
        id: 1,
        result: { hostContext: { theme: 'dark' } },
      },
    }),
  );
  await Promise.resolve();
  expect(document.body.dataset.theme).toBe('dark');
  expect(window.parent.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ method: 'ui/notifications/initialized' }),
    '*',
  );
});

it('shows the Genfeed readiness logo as the channel avatar', async () => {
  result('get_brand_publishing_readiness', [
    { canSchedule: true, providerKey: 'genfeed', state: 'publish_capable' },
  ]);

  await vi.runAllTimersAsync();

  const icon = document.querySelector(
    '[data-testid="preview-card"] [data-shape="circle"] svg',
  );
  expect(icon).not.toBeNull();
});

it('renders post content as text and ignores messages from other windows', () => {
  const payload = {
    structuredContent: {
      genfeedCards: buildCardView('get_posts', {
        posts: [
          {
            label: '<img src=x onerror=alert(1)>',
            description: '<script>bad()</script>',
          },
        ],
      }),
    },
  };
  message('ui/notifications/tool-result', payload, {} as Window);
  expect(document.querySelector('article')).toBeNull();
  message('ui/notifications/tool-result', payload);
  expect(document.querySelector('h2')?.textContent).toContain('<img');
  expect(document.querySelector('article img')).toBeNull();
  expect(document.querySelector('article script')).toBeNull();
});

it('renders image, video and audio controls using allowed origins', async () => {
  result('get_assets', [
    { id: 'img', category: 'IMAGE', url: 'https://cdn.genfeed.ai/image.png' },
  ]);
  expect(document.querySelector('img')?.getAttribute('src')).toBe(
    'https://cdn.genfeed.ai/image.png',
  );
  result('get_assets', [
    {
      id: 'vid',
      category: 'VIDEO',
      url: 'https://cdn.genfeed.ai/video.mp4',
      status: 'COMPLETED',
    },
  ]);
  const controls = document.querySelector('[aria-label="Video controls"]');
  const toggle = controls?.querySelector('button[aria-label="Play video"]');
  expect(toggle).toBeTruthy();
  const video = document.querySelector('video');
  video?.dispatchEvent(new Event('play'));
  await vi.advanceTimersByTimeAsync(0);
  expect(controls?.querySelector('button[aria-label="Pause video"]')).toBe(
    toggle,
  );
  expect(document.querySelector('video')?.autoplay).toBe(false);
  result('get_assets', [
    { id: 'audio', category: 'MUSIC', url: 'https://cdn.genfeed.ai/music.mp3' },
  ]);
  expect(document.querySelector('button[aria-label^="Play "]')).not.toBeNull();
});

it.each([
  [720, 1280],
  [1920, 1080],
  [1080, 1080],
])(
  'fits the video frame to its native %i × %i dimensions',
  async (width, height) => {
    result('generate', {
      id: 'native-video',
      category: 'VIDEO',
      status: 'COMPLETED',
      url: 'https://cdn.genfeed.ai/video.mp4',
    });
    const video = document.querySelector('video');
    if (!video) throw new Error('Expected the generated video');
    Object.defineProperty(video, 'videoWidth', {
      configurable: true,
      value: width,
    });
    Object.defineProperty(video, 'videoHeight', {
      configurable: true,
      value: height,
    });
    video.dispatchEvent(new Event('loadedmetadata', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
    const frame = video.closest<HTMLElement>('[data-testid="media-frame"]');
    // The control row needs its own space outside the picture's aspect ratio.
    expect(frame?.classList.contains('box-content')).toBe(true);
    expect(frame?.classList.contains('pb-12')).toBe(true);
    const [numerator, denominator = '1'] =
      frame?.style.aspectRatio.split('/') ?? [];
    expect(Number(numerator) / Number(denominator)).toBeCloseTo(width / height);
    expect(Number.parseFloat(frame?.style.maxWidth ?? '')).toBeCloseTo(
      (24 * width) / height,
    );
  },
);

it('renders the account as named facts without exposing identifiers (#7179)', () => {
  result('get_account', {
    credits: { balance: 88 },
    profile: {
      brandCount: 1,
      brands: [{ id: 'brand-private', name: 'Acme' }],
      organizationId: 'org-private',
      organizationName: 'Acme Studio',
      role: 'admin',
    },
  });

  const text = document.body.textContent ?? '';
  expect(document.querySelector('h2')?.textContent).toContain('Acme Studio');
  expect(text).toContain('Admin');
  expect(text).toContain('Acme');
  expect(text).toContain('Available');
  expect(text).toContain('88');
  expect(text).not.toMatch(/private/);
});

it('shows credits rounded to two decimals with the trend as a badge', () => {
  result('get_account', {
    profile: { organizationName: 'Acme Studio', role: 'admin' },
    usage: {
      currentBalance: 10230.381278999994,
      trendPercentage: -12.5,
      usage30Days: 301.4,
      usage7Days: 87.250000000001,
    },
  });

  const text = document.body.textContent ?? '';
  expect(text).toContain('10,230.38');
  expect(text).toContain('87.25');
  expect(text).toContain('301.4');
  expect(text).toContain('12.5%');
  expect(text).not.toContain('10230.381278999994');
});

it('shows stored article HTML as readable text in a Genfeed post card', () => {
  result('get_posts', {
    posts: [
      {
        id: 'article-post',
        label: 'A brand is a brief, not a prompt',
        platform: 'genfeed',
        description:
          '<p>A brand belongs in <strong>data</strong>.</p><p><img src="https://raw.githubusercontent.com/example/image.gif" alt="Demo"></p><p>Prompt, generate, approve. Q&amp;A.</p><script>bad()</script>',
      },
    ],
  });

  const card = document.querySelector('article.post');
  expect(card?.querySelector('.description')?.textContent).toBe(
    'A brand belongs in data.\n\nPrompt, generate, approve. Q&A.',
  );
  expect(card?.textContent).not.toContain('<p>');
  expect(card?.textContent).not.toContain('raw.githubusercontent.com');
  expect(card?.textContent).not.toContain('bad()');
  expect(card?.querySelector('script')).toBeNull();
});

it('reads article HTML without showing tags in the card or full reader', async () => {
  result('get_articles', {
    id: 'article-1',
    title: 'A brand is a brief',
    content:
      '<h2>Brand memory</h2><p>Read the <em>brief</em>.</p><p>Q&amp;A.</p>',
  });

  expect(document.querySelector('article .description')?.textContent).toBe(
    'Brand memory\n\nRead the brief.\n\nQ&A.',
  );
  document
    .querySelector<HTMLButtonElement>(
      'button[aria-label="Read the full article"]',
    )
    ?.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    'Brand memory\n\nRead the brief.\n\nQ&A.',
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain(
    '<p>',
  );
});

it('shows every generated caption in the existing post grid as safe text', () => {
  result('generate_content', {
    content: 'First caption',
    variations: [
      { content: 'First caption' },
      { content: '<img src=x onerror=alert(1)> Second caption' },
    ],
  });
  expect(document.querySelector('#cards')?.classList.contains('posts')).toBe(
    true,
  );
  expect(document.querySelectorAll('article.post')).toHaveLength(2);
  expect(
    Array.from(
      document.querySelectorAll('article.post > h2'),
      (node) => node.textContent,
    ),
  ).toEqual(['Variation 1', 'Variation 2']);
  expect(
    Array.from(
      document.querySelectorAll('article.post .description'),
      (node) => node.textContent,
    ),
  ).toEqual(['First caption', 'Second caption']);
  expect(document.querySelector('article img')).toBeNull();
});

it('uses shared cards, badges, typography and a CSP-compatible product font', () => {
  result('generate_content', {
    content: 'A product caption',
    platform: 'instagram',
    status: 'draft',
  });
  const card = document.querySelector('article.post');
  expect(
    card
      ?.querySelector('[data-testid="preview-card"]')
      ?.classList.contains('shadow-border'),
  ).toBe(true);
  expect(card?.querySelector('.status')?.textContent).toBe('Draft');
  expect(
    card?.querySelector('.description')?.classList.contains('text-sm'),
  ).toBe(true);
  expect(cardResource().text).toContain('@font-face');
  expect(cardResource().text).toContain(
    '/assets/fonts/dm-sans-variable.woff2?v=',
  );
  expect(cardResource().text).not.toContain('data:font/woff2');
  expect(cardResource().text).toContain('--font-dm-sans: "DM Sans"');
});

it('presents completed images without tool headings or opaque metadata', async () => {
  const imageId = testId('image');
  result('get_job_status', {
    category: 'IMAGE',
    createdAt: '2026-10-05T11:45:12.000Z',
    id: imageId,
    status: 'GENERATED',
    url: `https://cdn.genfeed.ai/ingredients/images/${imageId}`,
  });

  expect(document.querySelector('header')?.classList.contains('sr-only')).toBe(
    true,
  );
  expect(document.querySelector('.media-card h2')?.textContent).toBe('Image');
  expect(document.querySelector('article')?.textContent).not.toContain(imageId);
  expect(document.querySelector('article time')).toBeNull();
  expect(document.querySelector('article .meta')).toBeNull();
  expect(document.querySelector('article a')?.getAttribute('aria-label')).toBe(
    'Open image',
  );
  document
    .querySelector<HTMLButtonElement>('button[aria-label="Expand Image"]')
    ?.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('[role="dialog"] img')).not.toBeNull();
});

it('shows a media prompt under the file and restores other layouts', () => {
  result('get_job_status', {
    category: 'IMAGE',
    description: 'A logo on a white background',
    label: 'Genfeed logo',
    status: 'GENERATED',
    url: 'https://cdn.genfeed.ai/logo.jpg',
  });
  expect(document.querySelector('h2')?.textContent).toBe('Genfeed logo');
  expect(document.querySelector('article')?.textContent).toContain(
    'A logo on a white background',
  );
  result('get_posts', { posts: [{ label: 'Launch' }] });
  expect(document.querySelector('header')?.hidden).toBe(false);
  expect(document.body.classList.contains('media-view')).toBe(false);
  expect(document.querySelector('article.post')).not.toBeNull();
});

it('keeps a visible fallback when an attached post image fails', async () => {
  result('get_posts', {
    posts: [
      {
        label: 'Launch',
        media: [{ kind: 'image', url: 'https://cdn.genfeed.ai/missing.jpg' }],
      },
    ],
  });
  document.querySelector('article img')?.dispatchEvent(new Event('error'));
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('article .notice')?.textContent).toContain(
    'Preview unavailable',
  );
});

it('does not promise automatic updates when a pending job has no ID', () => {
  result('generate', { kind: 'image', status: 'PROCESSING' });
  expect(document.querySelector('.pending .notice')?.textContent).toBe(
    'Status unavailable. Ask your assistant to check this job.',
  );
  expect(document.querySelector('.bar.indeterminate')).toBeNull();
});

it('uses open-link for external media without loading unapproved origins', async () => {
  result('get_assets', [
    { category: 'IMAGE', url: 'https://external.example/image.png' },
  ]);
  expect(document.querySelector('img')).toBeNull();
  document.querySelector('a')?.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(window.parent.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'ui/open-link',
      params: { url: 'https://external.example/image.png' },
    }),
    '*',
  );
});

it('never prints the model text of a result that carries data', () => {
  message('ui/notifications/tool-result', {
    content: [{ type: 'text', text: 'Is Available: No' }],
    structuredContent: { data: { isAvailable: false } },
  });
  expect(document.body.textContent).not.toContain('Is Available');
  expect(document.body.textContent).toContain(
    'There is nothing to preview here.',
  );
});

it('replaces content on empty, error and approval results', () => {
  result('get_posts', { posts: [{ id: 'p1', label: 'Post' }] });
  result('get_posts', { posts: [] });
  expect(document.querySelector('article')).toBeNull();
  expect(document.body.textContent).toContain('No content found.');
  message('ui/notifications/tool-result', {
    isError: true,
    content: [{ type: 'text', text: 'Rate limited' }],
  });
  expect(document.body.textContent).toContain('Rate limited');
  message('ui/notifications/tool-result', {
    content: [{ type: 'text', text: 'Approval required' }],
  });
  expect(document.body.textContent).toContain('Approval required');
});

it('reads a long article in full and shows truncated list counts', async () => {
  result('get_articles', { title: 'Article', content: 'a'.repeat(900) });
  document
    .querySelector<HTMLButtonElement>(
      'button[aria-label="Read the full article"]',
    )
    ?.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    'a'.repeat(900),
  );
  result(
    'get_assets',
    Array.from({ length: 30 }, (_, id) => ({ id: String(id) })),
  );
  expect(document.querySelector('footer')?.textContent).toContain('24 of 30');
});

describe('a result longer than one page', () => {
  const posts = (count: number, prefix = 'Post') =>
    Array.from({ length: count }, (_, index) => ({
      description: `${prefix} text ${index + 1}.`,
      id: `${prefix}-${index + 1}`,
      platform: 'twitter',
      status: 'DRAFT',
    }));
  const shown = () =>
    [...(document.querySelector('#cards')?.children ?? [])].map(
      (item) => item.textContent?.match(/(Post|Fresh) text \d+\./)?.[0],
    );
  const pager = (label: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  async function press(label: string) {
    pager(label)?.click();
    await vi.advanceTimersByTimeAsync(0);
  }

  it('shows six posts a page and turns to the rest and back', async () => {
    result('get_posts', { posts: posts(8) });
    const first = [1, 2, 3, 4, 5, 6].map((id) => `Post text ${id}.`);
    expect(shown()).toEqual(first);
    expect(document.body.textContent).toContain('Page 1 of 2');
    expect(pager('Previous page')?.disabled).toBe(true);

    await press('Next page');
    expect(shown()).toEqual(['Post text 7.', 'Post text 8.']);
    expect(document.body.textContent).toContain('Page 2 of 2');
    expect(pager('Next page')?.disabled).toBe(true);

    await press('Previous page');
    expect(shown()).toEqual(first);
  });

  it('shows six Library assets a page', () => {
    result(
      'get_assets',
      Array.from({ length: 7 }, (_, id) => ({ id: String(id) })),
    );
    expect(document.querySelectorAll('article')).toHaveLength(6);
  });

  it('starts a new result at its first page', async () => {
    result('get_posts', { posts: posts(8) });
    await press('Next page');
    result('get_posts', { posts: posts(7, 'Fresh') });
    expect(shown()[0]).toBe('Fresh text 1.');
    expect(document.body.textContent).toContain('Page 1 of 2');
  });

  it('shows no pager for a single page', () => {
    result('get_posts', { posts: posts(6) });
    expect(shown()).toHaveLength(6);
    expect(pager('Next page')).toBeNull();
  });
});

/** jsdom lays nothing out, so every text reads as taller than its box. */
function overflowText() {
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(190);
}
function readMoreButton() {
  return [...document.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Read more',
  );
}

it('shows plain release text in the preview and after Read more', async () => {
  const body = 'Release details. '.repeat(40).trim();
  const description = `News & updates\n\n${body}\n\nEnd of release.`;
  result('get_scheduled_release', {
    baseContent: `<p>News &amp; updates</p><img src="https://example.com/image.png"><p>${body}</p><p>End of release.</p>`,
    id: 'release-1',
    status: 'PUBLISHED',
  });
  expect(document.querySelector('#cards .description')?.textContent).toBe(
    `${description.slice(0, 280)}…`,
  );
  readMoreButton()?.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(
    [...document.querySelectorAll('#cards .description')].map(
      (node) => node.textContent,
    ),
  ).toContain(description);
});

it('cuts a long post in its card and opens all of it from "Read more"', async () => {
  overflowText();
  const description = `${'A long line of the post. '.repeat(60)}The very end.`;
  result('get_posts', {
    posts: [{ description, id: 'long', platform: 'linkedin' }],
  });
  expect(document.querySelector('#cards .line-clamp-8')).not.toBeNull();
  readMoreButton()?.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    'The very end.',
  );
});

it('loads a channel avatar in a card fact only from a trusted origin', () => {
  const requested: string[] = [];
  const NativeImage = window.Image;
  const nativeSrc = Object.getOwnPropertyDescriptor(
    HTMLImageElement.prototype,
    'src',
  );
  vi.stubGlobal(
    'Image',
    class extends NativeImage {
      constructor() {
        super();
        Object.defineProperty(this, 'src', {
          get: () => nativeSrc?.get?.call(this) ?? '',
          set: (value: string) => {
            requested.push(value);
            nativeSrc?.set?.call(this, value);
          },
        });
      }
    },
  );
  result('get_scheduled_release', {
    id: 'release-1',
    status: 'SCHEDULED',
    targets: [
      {
        account: {
          avatarUrl: 'https://tracker.example/pixel.png',
          handle: 'acme',
          name: 'Acme',
        },
        platform: 'linkedin',
      },
    ],
    title: 'Launch',
  });

  expect(document.body.textContent).toContain('@acme');
  expect(requested).not.toContain('https://tracker.example/pixel.png');
});

it('reports a failed handshake instead of loading indefinitely', async () => {
  await vi.advanceTimersByTimeAsync(10001);
  expect(document.body.textContent).toContain('could not initialize');
});

it('renders avatars that only supply a thumbnail', () => {
  result('get_assets', [
    {
      category: 'AVATAR',
      name: 'Avatar',
      thumbnailUrl: 'https://cdn.genfeed.ai/avatar.png',
    },
  ]);
  expect(document.querySelector('img')?.getAttribute('src')).toBe(
    'https://cdn.genfeed.ai/avatar.png',
  );
  expect(document.querySelector('a')?.href).toBe(
    'https://cdn.genfeed.ai/avatar.png',
  );
});

it('reports host open-link failures returned as results', async () => {
  result('get_assets', [
    { category: 'IMAGE', url: 'https://external.example/image.png' },
  ]);
  document.querySelector('a')?.click();
  await vi.advanceTimersByTimeAsync(0);
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      data: { jsonrpc: '2.0', id: 2, result: { isError: true } },
    }),
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(document.querySelector('#notice')?.textContent).toContain(
    'could not open the link',
  );
});

it('reports natural body height so the host frame can shrink', async () => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  const bounds = vi.spyOn(document.body, 'getBoundingClientRect');
  bounds.mockReturnValue({ height: 800 } as DOMRect);
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      data: { jsonrpc: '2.0', id: 1, result: { hostContext: {} } },
    }),
  );
  await Promise.resolve();
  expect(window.parent.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'ui/notifications/size-changed',
      params: { height: 800 },
    }),
    '*',
  );
  bounds.mockReturnValue({ height: 200 } as DOMRect);
  result('get_posts', []);
  expect(window.parent.postMessage).toHaveBeenLastCalledWith(
    expect.objectContaining({
      method: 'ui/notifications/size-changed',
      params: { height: 200 },
    }),
    '*',
  );
});

it('renders the content calendar with gap days and draft counts', () => {
  result('get_posts', {
    days: 2,
    draftsCount: 1,
    gapDays: ['2026-10-05'],
    scheduled: [
      {
        description: '<b>Launch</b>',
        id: 'p1',
        platform: 'instagram',
        scheduledDate: '2026-10-04T09:00:00.000Z',
        status: 'scheduled',
      },
    ],
  });

  expect(document.getElementById('cards')?.classList.contains('calendar')).toBe(
    true,
  );
  const days = document.querySelectorAll('section.day');
  expect(days).toHaveLength(2);
  expect(days[0]?.querySelector('.slot')?.textContent).not.toContain('Launch');
  expect(days[0]?.querySelector('b')).toBeNull();
  expect(days[1]?.textContent).toContain('No posts');
  expect(document.getElementById('summary')?.textContent).toContain(
    '1 scheduled',
  );
  expect(document.getElementById('summary')?.textContent).toContain('1 draft');
});

it('renders posts as a social preview with platform, status and media', () => {
  result('get_posts', {
    posts: [
      {
        description: 'Hello world',
        id: 'p1',
        platform: 'linkedin',
        status: 'scheduled',
        thumbnailUrl: 'https://cdn.genfeed.ai/post.png',
        url: 'https://cdn.genfeed.ai/post.png',
      },
    ],
  });

  const post = document.querySelector('article.post');
  expect(post?.textContent).not.toContain('Your Account');
  expect(post?.textContent).toContain('LinkedIn');
  expect(post?.querySelector('.status')?.textContent).toBe('Scheduled');
  expect(post?.querySelector('.description')?.textContent).toBe('Hello world');
});

it('opens images in a lightbox and closes it with Escape', async () => {
  result('get_assets', [
    {
      category: 'IMAGE',
      id: 'img',
      label: 'Hero',
      url: 'https://cdn.genfeed.ai/hero.png',
    },
  ]);
  const zoom = document.querySelector<HTMLElement>('button.zoom');
  zoom?.click();
  await vi.advanceTimersByTimeAsync(0);

  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.getAttribute('aria-modal')).toBe('true');
  expect(dialog?.querySelector('img')?.getAttribute('src')).toBe(
    'https://cdn.genfeed.ai/hero.png',
  );
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(zoom);
});

it('polls a pending job through the host and swaps in the finished video', async () => {
  result('generate', {
    category: 'VIDEO',
    id: 'job-1',
    progress: 40,
    status: 'PROCESSING',
  });
  expect(
    document
      .querySelector('[role="progressbar"]')
      ?.getAttribute('aria-valuenow'),
  ).toBe('40');
  expect(document.querySelector('video')).toBeNull();

  await vi.advanceTimersByTimeAsync(5000);
  const call = vi
    .mocked(window.parent.postMessage)
    .mock.calls.map(
      ([data]) => data as { id?: number; method?: string; params?: unknown },
    )
    .find((data) => data.method === 'tools/call');
  expect(call?.params).toEqual({
    arguments: { action: 'job', input: { jobId: 'job-1' } },
    name: 'check_job',
  });

  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      data: {
        jsonrpc: '2.0',
        id: call?.id,
        result: {
          structuredContent: {
            genfeedCards: buildCardView('get_job_status', {
              category: 'VIDEO',
              id: 'job-1',
              status: 'COMPLETED',
              thumbnailUrl: 'https://cdn.genfeed.ai/poster.jpg',
              url: 'https://cdn.genfeed.ai/video.mp4',
            }),
          },
        },
      },
    }),
  );
  await Promise.resolve();
  await Promise.resolve();

  const video = document.querySelector('video');
  expect(video?.getAttribute('src')).toBe('https://cdn.genfeed.ai/video.mp4');
  expect(video?.poster).toBe('https://cdn.genfeed.ai/poster.jpg');
  expect(video?.preload).toBe('metadata');
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
});

describe('a check on a job that is still running', () => {
  const running = {
    category: 'VIDEO',
    id: 'job-1',
    progress: 98,
    status: 'PROCESSING',
  };

  it('takes one line instead of a second loading preview, and does not poll', async () => {
    result('get_job_status', running);
    expect(document.body.textContent).toContain(
      'Video still generating when checked · 98%',
    );
    expect(
      document.querySelector('[data-slot="generation-placeholder"]'),
    ).toBeNull();
    expect(document.querySelector('[role="progressbar"]')).toBeNull();
    await vi.advanceTimersByTimeAsync(15000);
    expect(hostCalls('tools/call')).toHaveLength(0);
  });

  it('opens the live preview on request, for a job started elsewhere', async () => {
    result('get_job_status', running);
    [...document.querySelectorAll('button')]
      .find((button) => button.textContent === 'Show preview')
      ?.click();
    expect(
      document.querySelector('[data-slot="generation-placeholder"]'),
    ).not.toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    reply(hostCalls('tools/call').at(-1)?.id, {
      structuredContent: {
        genfeedCards: buildCardView('get_job_status', {
          ...running,
          status: 'COMPLETED',
          url: 'https://cdn.genfeed.ai/video.mp4',
        }),
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('video')?.getAttribute('src')).toBe(
      'https://cdn.genfeed.ai/video.mp4',
    );
  });

  it('shows the finished file in full', () => {
    result('get_job_status', {
      ...running,
      status: 'COMPLETED',
      url: 'https://cdn.genfeed.ai/video.mp4',
    });
    expect(document.querySelector('video')).not.toBeNull();
    expect(document.body.textContent).not.toContain('when checked');
  });
});

it('polls a pending job in the organization its card was created in', async () => {
  const view = buildCardView('generate', {
    category: 'VIDEO',
    id: 'job-1',
    progress: 40,
    status: 'PROCESSING',
  });
  message('ui/notifications/tool-result', {
    structuredContent: {
      genfeedCards: {
        ...view,
        cards: view?.cards.map((card) => ({ ...card, organization: 'org-b' })),
      },
    },
  });

  await vi.advanceTimersByTimeAsync(5000);
  const call = vi
    .mocked(window.parent.postMessage)
    .mock.calls.map(([data]) => data as { method?: string; params?: unknown })
    .find((data) => data.method === 'tools/call');
  expect(call?.params).toEqual({
    arguments: {
      action: 'job',
      input: { jobId: 'job-1' },
      organization: 'org-b',
    },
    name: 'check_job',
  });
});

it('shows backend stage and progress updates, then stops at failure without resubmitting', async () => {
  result('generate', {
    category: 'VIDEO',
    id: 'job-failure',
    status: 'QUEUED',
  });
  expect(
    document
      .querySelector('[role="progressbar"]')
      ?.getAttribute('aria-valuenow'),
  ).toBe('0');
  await vi.advanceTimersByTimeAsync(5000);
  reply(hostCalls('tools/call').at(-1)?.id, {
    structuredContent: {
      genfeedCards: buildCardView('get_job_status', {
        category: 'VIDEO',
        id: 'job-failure',
        status: 'PROCESSING',
        stage: 'Rendering video',
        progress: 42,
      }),
    },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(document.body.textContent).toContain('Rendering video');
  expect(document.body.textContent).toContain('42%');
  expect(
    document
      .querySelector('[role="progressbar"]')
      ?.getAttribute('aria-valuenow'),
  ).toBe('42');
  await vi.advanceTimersByTimeAsync(5000);
  reply(hostCalls('tools/call').at(-1)?.id, {
    structuredContent: {
      genfeedCards: buildCardView('get_job_status', {
        category: 'VIDEO',
        id: 'job-failure',
        status: 'FAILED',
        message: 'Provider rejected the request',
      }),
    },
  });
  await vi.advanceTimersByTimeAsync(15000);
  expect(document.body.textContent).toContain('Failed');
  expect(document.body.textContent).toContain('Provider rejected the request');
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
  expect(hostCalls('tools/call').map((call) => call.params)).toEqual([
    {
      name: 'check_job',
      arguments: { action: 'job', input: { jobId: 'job-failure' } },
    },
    {
      name: 'check_job',
      arguments: { action: 'job', input: { jobId: 'job-failure' } },
    },
  ]);
});

it('declares inline and fullscreen display modes at initialization', () => {
  expect(window.parent.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'ui/initialize',
      params: expect.objectContaining({
        appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
      }),
    }),
    '*',
  );
});

it('stops polling a job once a newer result replaces the view', async () => {
  result('generate', {
    category: 'VIDEO',
    id: 'job-old',
    status: 'PROCESSING',
  });
  await vi.advanceTimersByTimeAsync(5000);
  const calls = () =>
    vi
      .mocked(window.parent.postMessage)
      .mock.calls.map(([data]) => data as { id?: number; method?: string })
      .filter((data) => data.method === 'tools/call');
  const inFlight = calls()[0];
  expect(inFlight).toBeDefined();

  result('get_posts', { posts: [{ id: 'p1', description: 'New view' }] });
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      data: {
        jsonrpc: '2.0',
        id: inFlight?.id,
        result: {
          structuredContent: {
            genfeedCards: buildCardView('get_job_status', {
              category: 'VIDEO',
              id: 'job-old',
              status: 'PROCESSING',
            }),
          },
        },
      },
    }),
  );
  await vi.advanceTimersByTimeAsync(30000);

  expect(calls()).toHaveLength(1);
  expect(document.querySelector('video')).toBeNull();
  expect(document.querySelector('article.post')).not.toBeNull();
});

it('files calendar posts under the viewer-local day of their time', () => {
  const scheduledDate = '2026-10-04T01:00:00.000Z';
  result('get_posts', {
    days: 2,
    draftsCount: 0,
    gapDays: [],
    scheduled: [{ description: 'Late post', id: 'p1', scheduledDate }],
  });

  const local = new Date(scheduledDate);
  const label = local.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
  const column = Array.from(document.querySelectorAll('section.day')).find(
    (day) => day.querySelector('.slot'),
  );
  expect(column?.querySelector('h2')?.textContent).toContain(label);
  expect(column?.querySelector('.slot')?.textContent).toContain(
    local.toLocaleString(undefined, { timeStyle: 'short' }),
  );
});

describe('calendar slots', () => {
  const scheduled = (description: string) =>
    result('get_posts', {
      days: 1,
      draftsCount: 0,
      gapDays: [],
      scheduled: [
        {
          description,
          id: 'p1',
          platform: 'x',
          scheduledDate: '2026-10-04T14:30:00.000Z',
        },
      ],
    });
  const slot = () => document.querySelector<HTMLButtonElement>('.slot button');

  it('shows a scheduled post as a compact block, not its text', () => {
    const text = 'A long post. '.repeat(30).trim();
    scheduled(text);
    expect(slot()).not.toBeNull();
    expect(document.querySelector('.slot')?.textContent).not.toContain(
      'A long',
    );
    expect(document.querySelector('.slot')?.textContent).toContain(
      new Date('2026-10-04T14:30:00.000Z').toLocaleString(undefined, {
        timeStyle: 'short',
      }),
    );
    expect(slot()?.getAttribute('aria-label')).toContain('A long post.');
  });

  it('shows the whole post when the block is hovered or focused', async () => {
    const text = 'First line.\nSecond line, in full.';
    scheduled(text);
    expect(document.body.textContent).not.toContain('Second line');
    slot()?.focus();
    await vi.advanceTimersByTimeAsync(300);
    const card = document.querySelector('[data-radix-popper-content-wrapper]');
    expect(card?.textContent).toContain('First line.');
    expect(card?.textContent).toContain('Second line, in full.');
  });

  describe('of a published post', () => {
    const publishedUrl = 'https://x.com/genfeed/status/1';
    beforeEach(() => {
      result('get_posts', {
        days: 1,
        draftsCount: 0,
        gapDays: [],
        scheduled: [
          {
            description: 'It is live',
            id: 'p1',
            media: [
              {
                id: 'm1',
                kind: 'image',
                url: 'https://cdn.genfeed.ai/live.png',
              },
            ],
            platform: 'x',
            publishedUrl,
            scheduledDate: '2026-10-04T14:30:00.000Z',
            status: 'published',
          },
          {
            description: 'Still to come',
            id: 'p2',
            platform: 'x',
            scheduledDate: '2026-10-04T15:30:00.000Z',
            status: 'scheduled',
          },
        ],
      });
    });

    it('shows its real status and counts each status apart', () => {
      const slots = document.querySelectorAll('.slot');
      expect(slots[0]?.textContent).toContain('Published');
      expect(slots[0]?.textContent).not.toContain('Scheduled');
      expect(slots[1]?.textContent).toContain('Scheduled');
      const summary = document.getElementById('summary')?.textContent;
      expect(summary).toContain('1 published');
      expect(summary).toContain('1 scheduled');
    });

    it('opens the public post, and offers no link for one that is not live', async () => {
      const links = document.querySelectorAll<HTMLElement>(
        '[aria-label="Open published post"]',
      );
      expect(links).toHaveLength(1);
      links[0]?.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(hostCalls('ui/open-link')[0]?.params).toEqual({
        url: publishedUrl,
      });
    });

    it('shows its picture with the text when hovered or focused', async () => {
      slot()?.focus();
      await vi.advanceTimersByTimeAsync(300);
      const card = document.querySelector(
        '[data-radix-popper-content-wrapper]',
      );
      expect(card?.querySelector('img[alt="Post media"]')).not.toBeNull();
    });
  });
});

it('lets a draft without a channel browse every slide in publishing order', () => {
  const media = Array.from({ length: 12 }, (_, order) => ({
    assetId: `slide-${order}`,
    kind: 'image',
    order,
    url: `https://cdn.genfeed.ai/slide-${order}.png`,
  }));
  result('get_posts', { post: { id: 'draft', status: 'draft', media } });

  const track = document.querySelector<HTMLElement>(
    '[data-testid="preview-carousel-track"]',
  );
  assert.isNotNull(track);
  expect(
    Array.from(track.querySelectorAll('img'), (image) => image.src),
  ).toEqual(media.map((item) => item.url));
  const buttons = document.querySelectorAll<HTMLButtonElement>(
    '[data-testid="preview-carousel-thumbnails"] button',
  );
  expect(buttons).toHaveLength(media.length);
  Object.defineProperty(track, 'clientWidth', { value: 320 });
  track.scrollTo = (options?: ScrollToOptions | number) => {
    track.scrollLeft =
      typeof options === 'number' ? options : (options?.left ?? 0);
  };
  buttons[11].click();
  expect(track.scrollLeft).toBe(11 * 320);
});

it('lays out every post attachment and plays media that carries a URL', () => {
  result('get_posts', {
    posts: [
      {
        description: 'Carousel',
        id: 'p1',
        media: [
          { assetId: 'a1', kind: 'image', order: 0 },
          { assetId: 'a2', kind: 'image', order: 1 },
          { assetId: 'a3', kind: 'video', order: 2 },
        ],
        platform: 'instagram',
      },
      {
        description: 'Clip',
        id: 'p2',
        media: [
          {
            assetId: 'v1',
            kind: 'video',
            url: 'https://cdn.genfeed.ai/clip.mp4',
          },
        ],
        platform: 'tiktok',
      },
    ],
  });

  const [carousel, clip] = Array.from(
    document.querySelectorAll('article.post'),
  );
  expect(carousel?.textContent).toContain('Attachment preview unavailable');
  expect(
    carousel?.querySelectorAll('[data-testid^="platform-preview-media-"]'),
  ).toHaveLength(3);
  expect(clip?.querySelector('video')?.getAttribute('src')).toBe(
    'https://cdn.genfeed.ai/clip.mp4',
  );
});

it('keeps keyboard focus inside the shared dialog and hides the background', async () => {
  result('get_assets', [
    { category: 'IMAGE', id: 'img', url: 'https://cdn.genfeed.ai/hero.png' },
  ]);
  document.querySelector<HTMLElement>('button.zoom')?.click();
  await vi.advanceTimersByTimeAsync(0);
  const close = document.querySelector<HTMLElement>('.lightbox .close');

  expect(
    document.getElementById('cards')?.closest('[aria-hidden="true"]'),
  ).not.toBeNull();
  document.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      cancelable: true,
    }),
  );
  expect(document.activeElement).toBe(close);
  close?.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(
    document.getElementById('cards')?.closest('[aria-hidden="true"]'),
  ).toBeNull();
});

it('keeps checking a slow job beyond five minutes until a terminal result arrives', async () => {
  result('generate', {
    category: 'VIDEO',
    id: 'job-slow',
    status: 'PROCESSING',
  });
  for (let attempt = 0; attempt < 60; attempt++) {
    await vi.advanceTimersByTimeAsync(5000);
    const call = vi
      .mocked(window.parent.postMessage)
      .mock.calls.map(([data]) => data as { id?: number; method?: string })
      .filter((data) => data.method === 'tools/call')
      .at(-1);
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        data: { jsonrpc: '2.0', id: call?.id, result: {} },
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  }
  await vi.advanceTimersByTimeAsync(5000);
  expect(hostCalls('tools/call')).toHaveLength(61);
  // Past the usual duration the estimate holds just short of done.
  const estimate = Number(
    document
      .querySelector('[role="progressbar"]')
      ?.getAttribute('aria-valuenow'),
  );
  expect(estimate).toBeGreaterThanOrEqual(95);
  expect(estimate).toBeLessThan(100);
  reply(hostCalls('tools/call').at(-1)?.id, {
    structuredContent: {
      genfeedCards: buildCardView('get_job_status', {
        category: 'VIDEO',
        id: 'job-slow',
        status: 'FAILED',
      }),
    },
  });
  await vi.advanceTimersByTimeAsync(15000);
  expect(document.body.textContent).toContain('Failed');
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
  expect(hostCalls('tools/call')).toHaveLength(61);
});

it('marks the viewer-local current calendar day with a shared badge', () => {
  const date = new Date();
  const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  message('ui/notifications/tool-result', {
    structuredContent: {
      genfeedCards: {
        title: 'Calendar',
        layout: 'calendar',
        total: 0,
        cards: [],
        calendar: { days: [{ date: key, posts: [] }], draftsCount: 0 },
      },
    },
  });
  const today = document.querySelector('section[aria-current="date"]');
  expect(today?.textContent).toContain('Today');
  expect(today?.textContent).toContain('No posts');
  expect(today?.querySelector('h2')).not.toBeNull();
});

it('keeps long preview titles readable rather than truncating them', () => {
  const label =
    'A long generated title with enough words to wrap across narrow screens';
  result('get_job_status', {
    category: 'IMAGE',
    status: 'GENERATED',
    id: 'wrapped-title',
    label,
    url: 'https://cdn.genfeed.ai/qa.png',
  });
  const title = document.querySelector('.media-card h2');
  expect(title?.textContent).toBe(label);
  expect(title?.classList.contains('truncate')).toBe(false);
  expect(document.querySelector('h1')?.closest('[hidden]')).toBeNull();
});

it('shows the external fallback when shared video playback rejects', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(
    new Error('Playback unavailable'),
  );
  result('get_job_status', {
    category: 'VIDEO',
    status: 'GENERATED',
    label: 'Clip',
    url: 'https://cdn.genfeed.ai/qa.mp4',
  });
  document
    .querySelector<HTMLButtonElement>('button[aria-label="Play video"]')
    ?.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('video')).toBeNull();
  expect(document.querySelector('article')?.textContent).toContain(
    'Preview unavailable. Open the media link to view it.',
  );
  expect(document.querySelector('img[alt="Video unavailable"]')).toBeNull();
});

it.each([4, 7])(
  'refreshes all %i scheduled slides and thumbnails through the scoped post read',
  async (count) => {
    const view = (version: string) => {
      const media = Array.from({ length: count }, (_, order) => ({
        assetId: `asset-${order}`,
        kind: 'image',
        order,
        url: `https://cdn.genfeed.ai/${order}.png?v=${version}`,
        thumbnailUrl: `https://cdn.genfeed.ai/${order}.webp?v=${version}`,
      }));
      return buildCardView('get_posts', {
        post: {
          id: 'post-1',
          platform: 'instagram',
          status: 'scheduled',
          media,
        },
      });
    };
    const stale = view('old');
    message('ui/notifications/tool-result', {
      structuredContent: {
        genfeedCards: {
          ...stale,
          cards: stale?.cards.map((card) => ({
            ...card,
            organization: 'org-b',
          })),
        },
      },
    });
    const images = (part: string) =>
      Array.from(
        document.querySelectorAll<HTMLImageElement>(
          `[data-testid="preview-carousel-${part}"] img`,
        ),
      );
    expect(images('track')).toHaveLength(count);
    for (const image of images('track'))
      image.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(10);
    const postRead = {
      name: 'get_content',
      arguments: {
        action: 'posts',
        input: { postId: 'post-1' },
        organization: 'org-b',
      },
    };
    expect(hostCalls('tools/call').map((call) => call.params)).toEqual([
      postRead,
    ]);
    if (count === 7) {
      reply(hostCalls('tools/call').at(-1)?.id, {
        structuredContent: { genfeedCards: stale },
      });
      await vi.advanceTimersByTimeAsync(10);
      const reload = [...document.querySelectorAll('button')].find(
        (button) => button.textContent === 'Reload preview',
      );
      assert.isDefined(reload);
      reload.click();
      await vi.advanceTimersByTimeAsync(10);
      expect(hostCalls('tools/call').at(-1)?.params).toEqual(postRead);
    }
    reply(hostCalls('tools/call').at(-1)?.id, {
      structuredContent: { genfeedCards: view('fresh') },
    });
    await vi.advanceTimersByTimeAsync(10);
    for (const [part, ext] of [
      ['track', 'png'],
      ['thumbnails', 'webp'],
    ]) {
      expect(images(part).map((image) => image.src)).toEqual(
        Array.from(
          { length: count },
          (_, i) => `https://cdn.genfeed.ai/${i}.${ext}?v=fresh`,
        ),
      );
    }
    expect(document.body.textContent).not.toContain('Preview unavailable');
  },
);

it('keeps the original post on changed attachments and retries an unchanged URL on manual reload', async () => {
  const post = (assetId: string) =>
    buildCardView('get_posts', {
      post: {
        id: 'scheduled',
        platform: 'instagram',
        status: 'scheduled',
        media: [
          {
            assetId,
            kind: 'image',
            url: `https://cdn.genfeed.ai/${assetId}.png`,
          },
        ],
      },
    });
  const original = post('original');
  message('ui/notifications/tool-result', {
    structuredContent: { genfeedCards: original },
  });
  const image = () =>
    document.querySelector('img[src="https://cdn.genfeed.ai/original.png"]');
  const first = image();
  assert.isNotNull(first);
  first.dispatchEvent(new Event('error'));
  await vi.advanceTimersByTimeAsync(10);
  reply(hostCalls('tools/call').at(-1)?.id, {
    structuredContent: { genfeedCards: post('replacement') },
  });
  await vi.advanceTimersByTimeAsync(10);
  expect(image()).toBe(first);
  const reload = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === 'Reload preview',
  );
  assert.isDefined(reload);
  reload.click();
  await vi.advanceTimersByTimeAsync(10);
  reply(hostCalls('tools/call').at(-1)?.id, {
    structuredContent: { genfeedCards: original },
  });
  await vi.advanceTimersByTimeAsync(10);
  expect(image()).not.toBeNull();
  expect(image()).not.toBe(first);
  expect(document.body.textContent).not.toContain('Preview unavailable');
});

describe('a Library video whose signed link expired', () => {
  const stale = 'https://cdn.genfeed.ai/clip.mp4?Expires=1';
  const fresh = 'https://cdn.genfeed.ai/clip.mp4?Expires=2';
  const libraryVideo = (url: string) =>
    buildCardView('get_assets', {
      assets: [{ category: 'VIDEO', id: 'video-1', status: 'GENERATED', url }],
    });
  // A refused read settles a few microtask turns after the reply.
  const settle = () => vi.advanceTimersByTimeAsync(10);
  const showStaleCard = async () => {
    const view = libraryVideo(stale);
    message('ui/notifications/tool-result', {
      structuredContent: {
        genfeedCards: {
          ...view,
          cards: view?.cards.map((card) => ({
            ...card,
            organization: 'org-b',
          })),
        },
      },
    });
    document.querySelector('video')?.dispatchEvent(new Event('error'));
    await settle();
  };
  const openLink = () =>
    document.querySelector('a[aria-label="Open video"]')?.getAttribute('href');

  it('reads the job through check_job in its organization and swaps the player and open link to the fresh link', async () => {
    await showStaleCard();
    expect(hostCalls('tools/call').map((call) => call.params)).toEqual([
      {
        name: 'check_job',
        arguments: {
          action: 'job',
          input: { jobId: 'video-1' },
          organization: 'org-b',
        },
      },
    ]);
    reply(hostCalls('tools/call').at(-1)?.id, {
      structuredContent: { genfeedCards: libraryVideo(fresh) },
    });
    await settle();

    expect(document.querySelector('video')?.getAttribute('src')).toBe(fresh);
    expect(openLink()).toBe(fresh);
    expect(document.body.textContent).not.toContain('Preview unavailable');
  });

  it('keeps the notice and offers a reload when the host refuses the read', async () => {
    await showStaleCard();
    reply(
      hostCalls('tools/call').at(-1)?.id,
      { code: -32601, message: 'Tool not allowed' },
      true,
    );
    await settle();

    expect(document.body.textContent).toContain(
      'Preview unavailable. Open the media link to view it.',
    );
    expect(document.querySelector('video')).toBeNull();
    expect(openLink()).toBe(stale);
  });

  it('shows the player again when a manual reload reads the same address', async () => {
    await showStaleCard();
    reply(hostCalls('tools/call').at(-1)?.id, {
      structuredContent: { genfeedCards: libraryVideo(stale) },
    });
    await settle();
    expect(document.querySelector('video')).toBeNull();
    expect(document.body.textContent).toContain('Preview unavailable');

    [...document.querySelectorAll('button')]
      .find((button) => button.textContent === 'Reload preview')
      ?.click();
    await settle();
    expect(hostCalls('tools/call')).toHaveLength(2);
    reply(hostCalls('tools/call').at(-1)?.id, {
      structuredContent: { genfeedCards: libraryVideo(stale) },
    });
    await settle();

    expect(document.querySelector('video')?.getAttribute('src')).toBe(stale);
    expect(document.body.textContent).not.toContain('Preview unavailable');

    document.querySelector('video')?.dispatchEvent(new Event('error'));
    await settle();
    expect(document.body.textContent).toContain('Preview unavailable');
    expect(hostCalls('tools/call')).toHaveLength(2);
  });
});

it('uses dedicated social previews with account identity, every attachment and display-only status', () => {
  result('get_posts', {
    posts: [
      {
        id: 'p1',
        platform: 'instagram',
        status: 'draft',
        description: 'Launch',
        author: { name: 'Genfeed', handle: 'genfeed' },
        media: [
          { id: 'a1', kind: 'image', url: 'https://cdn.genfeed.ai/one.png' },
          { id: 'a2', kind: 'image', url: 'https://cdn.genfeed.ai/two.png' },
        ],
      },
    ],
  });
  const post = document.querySelector('article.post');
  expect(
    post?.querySelector('[aria-label="Instagram platform preview"]'),
  ).not.toBeNull();
  expect(post?.textContent).toContain('Genfeed');
  expect(post?.textContent).toContain('@genfeed');
  expect(post?.textContent).not.toContain('hidden from scheduler publishing');
  expect(post?.textContent).not.toContain('@youraccount');
  expect(post?.querySelectorAll('button.zoom img')).toHaveLength(2);
});

it('explains unsupported files while retaining the open action', () => {
  result('get_assets', [
    {
      id: 'file',
      category: 'DOCUMENT',
      url: 'https://cdn.genfeed.ai/file.txt',
    },
  ]);
  expect(document.querySelector('article')?.textContent).toContain(
    'No inline preview for this file.',
  );
  expect(document.querySelector<HTMLAnchorElement>('article a')?.href).toBe(
    'https://cdn.genfeed.ai/file.txt',
  );
});

it('lists only origins a browser iframe can load in the card CSP', () => {
  const { _meta } = cardResource([
    'https://cdn.genfeed.ai',
    'http://files.genfeed.internal:3012',
    'http://localhost:3012',
    'http://media.example',
  ]);
  const domains = _meta.ui.csp.resourceDomains;

  expect(domains).toEqual(
    expect.arrayContaining(['https://cdn.genfeed.ai', 'http://localhost:3012']),
  );
  expect(domains).not.toContain('http://files.genfeed.internal:3012');
  expect(domains).not.toContain('http://media.example');
});

it('lets the card reach only the origins it is given, none by default', () => {
  expect(cardResource()._meta.ui.csp.connectDomains).toEqual([]);
  expect(
    cardResource([], undefined, ['https://mcp.genfeed.ai'])._meta.ui.csp
      .connectDomains,
  ).toEqual(['https://mcp.genfeed.ai']);
});

describe('organization switcher', () => {
  const organizations = [
    { id: 'org-a', isActive: true, label: 'Acme' },
    { id: 'org-b', isActive: false, label: 'Beta' },
  ];

  it('shows the active organization in a dropdown with its brands', () => {
    result('get_orgs', {
      activeOrganizationId: 'org-a',
      brands: [
        { id: 'brand-1', label: 'Acme Main' },
        { id: 'brand-2', label: 'Acme Labs' },
      ],
      canSwitchOrganizations: true,
      organizations,
    });

    const trigger = document.querySelector('[role="combobox"]');
    expect(trigger?.textContent).toContain('Acme');
    // Organization names are user-authored: the dropdown must not Title Case them.
    expect(trigger?.classList.contains('normal-case')).toBe(true);
    expect(document.body.textContent).toContain('Acme Main');
    expect(document.body.textContent).toContain('Acme Labs');
    expect(document.body.textContent).not.toContain(
      'limited to one organization',
    );
  });

  it('shows the organization as plain text when switching is off', () => {
    result('get_orgs', {
      activeOrganizationId: 'org-a',
      brands: [],
      canSwitchOrganizations: false,
      organizations,
    });

    expect(document.querySelector('[role="combobox"]')).toBeNull();
    expect(document.body.textContent).toContain('Acme');
    expect(document.body.textContent).toContain('limited to one organization');
    expect(document.body.textContent).toContain(
      'No brands in this organization yet.',
    );
  });

  it('switches organization through the host and shows the new brands', async () => {
    result('get_orgs', {
      activeOrganizationId: 'org-a',
      brands: [{ id: 'brand-1', label: 'Acme Main' }],
      canSwitchOrganizations: true,
      organizations,
    });
    window.HTMLElement.prototype.scrollIntoView = () => undefined;
    window.HTMLElement.prototype.hasPointerCapture = () => false;
    window.HTMLElement.prototype.releasePointerCapture = () => undefined;

    const trigger = document.querySelector<HTMLElement>('[role="combobox"]');
    if (!trigger) throw new Error('Missing organization dropdown');
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }),
    );
    await vi.advanceTimersByTimeAsync(0);
    const option = [
      ...document.querySelectorAll<HTMLElement>('[role="option"]'),
    ].find((item) => item.textContent === 'Beta');
    if (!option) throw new Error('Missing Beta option');
    option.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    option.click();
    await vi.advanceTimersByTimeAsync(0);

    const call = vi
      .mocked(window.parent.postMessage)
      .mock.calls.map(
        ([data]) => data as { id?: number; method?: string; params?: unknown },
      )
      .find((data) => data.method === 'tools/call');
    expect(call?.params).toEqual({
      arguments: { action: 'organizations', organization: 'org-b' },
      name: 'get_context',
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        data: {
          jsonrpc: '2.0',
          id: call?.id,
          result: {
            structuredContent: {
              genfeedCards: buildCardView('get_orgs', {
                activeOrganizationId: 'org-b',
                brands: [{ id: 'brand-9', label: 'Beta Studio' }],
                canSwitchOrganizations: true,
                organizations: [
                  { id: 'org-a', isActive: false, label: 'Acme' },
                  { id: 'org-b', isActive: true, label: 'Beta' },
                ],
              }),
            },
          },
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(document.body.textContent).toContain('Beta Studio');
    expect(document.body.textContent).not.toContain('Acme Main');
  });
});

describe('brand gallery', () => {
  const brands = [
    {
      id: 'brand-1',
      isActive: true,
      label: 'Acme Main',
      logo: { cdnUrl: 'https://cdn.genfeed.ai/acme.png', id: 'asset-1' },
      slug: 'acme',
    },
    { id: 'brand-2', label: 'Acme Labs', slug: 'labs' },
  ];

  it('shows the logo or initials and a Select button per brand', () => {
    result('get_brands', { brands });

    const rows = document.querySelectorAll('.brands li');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('@acme');
    expect(rows[1].textContent).toContain('AL');
    expect(
      [...document.querySelectorAll('button')].map((button) =>
        button.getAttribute('aria-label'),
      ),
    ).toEqual(['Select Acme Main', 'Select Acme Labs']);
  });

  it('tells the host which brand to use and marks it selected', async () => {
    result('get_brands', { brands });

    document
      .querySelector<HTMLButtonElement>('button[aria-label="Select Acme Labs"]')
      ?.click();
    await vi.advanceTimersByTimeAsync(0);

    const call = vi
      .mocked(window.parent.postMessage)
      .mock.calls.map(
        ([data]) => data as { id?: number; method?: string; params?: unknown },
      )
      .find((data) => data.method === 'ui/message');
    expect(call?.params).toMatchObject({
      content: [{ text: expect.stringContaining('brandId brand-2') }],
      role: 'user',
    });
    // The member-written brand name never reaches the user-role message.
    expect(JSON.stringify(call?.params)).not.toContain('Acme Labs');

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        data: { jsonrpc: '2.0', id: call?.id, result: {} },
      }),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(
      document.querySelector<HTMLButtonElement>(
        'button[aria-label="Select Acme Labs"]',
      )?.textContent,
    ).toBe('Selected');
  });

  it('falls back to a line the user can paste when the host refuses', async () => {
    result('get_brands', { brands });

    document
      .querySelector<HTMLButtonElement>('button[aria-label="Select Acme Main"]')
      ?.click();
    await vi.advanceTimersByTimeAsync(0);
    const call = vi
      .mocked(window.parent.postMessage)
      .mock.calls.map(([data]) => data as { id?: number; method?: string })
      .find((data) => data.method === 'ui/message');
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        data: {
          jsonrpc: '2.0',
          id: call?.id,
          error: { code: -32601, message: 'Method not supported' },
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(document.querySelector('#notice')?.textContent).toContain(
      'brandId brand-1',
    );
  });

  it('sends one selection while a previous one is still pending', async () => {
    result('get_brands', { brands });

    const button = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Select Acme Main"]',
    );
    button?.click();
    button?.click();
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Select Acme Labs"]')
      ?.click();
    await vi.advanceTimersByTimeAsync(0);

    expect(
      vi
        .mocked(window.parent.postMessage)
        .mock.calls.filter(
          ([data]) => (data as { method?: string }).method === 'ui/message',
        ),
    ).toHaveLength(1);
  });
});

it('shows article cards with a status badge and a reader, not raw identifiers', () => {
  result('get_articles', [
    {
      articleId: 'article-123',
      description: 'A launch post',
      status: 'draft',
      title: 'Launch day',
    },
  ]);

  const article = document.querySelector('article.content-card');
  expect(article?.textContent).toContain('Draft');
  expect(
    article?.querySelector('button[aria-label="Read the full article"]'),
  ).not.toBeNull();
  expect(article?.textContent).not.toContain('article-123');
});

it('keeps a post on screen when its video fails to load', async () => {
  message('ui/notifications/tool-result', {
    structuredContent: {
      genfeedCards: {
        cards: [
          {
            date: '2026-10-26T09:00:00Z',
            description: 'Our launch video.',
            id: 'p1',
            kind: 'post',
            media: [
              {
                id: 'm1',
                kind: 'video',
                thumbnailUrl: 'https://cdn.genfeed.ai/poster.jpg',
                url: 'https://cdn.genfeed.ai/video.mp4',
              },
            ],
            mediaKind: 'video',
            mediaUrl: 'https://cdn.genfeed.ai/video.mp4',
            platform: 'instagram',
            status: 'published',
            title: 'Published',
          },
        ],
        layout: 'posts',
        title: 'Posts',
        total: 1,
      },
    },
  });
  const video = document.querySelector('article video');
  expect(video).not.toBeNull();
  // An expired or blocked media URL: the shared player swaps in its fallback.
  video?.dispatchEvent(new Event('error'));
  await vi.runAllTimersAsync();
  expect(document.querySelector('h1')?.textContent).toBe('Posts');
  expect(document.body.textContent).toContain('Our launch video.');
  expect(
    document.querySelector('article img[alt="Video unavailable"]'),
  ).not.toBeNull();
});

describe('approval card', () => {
  const approval = {
    content: [{ text: 'needs approval', type: 'text' }],
    isError: true,
    structuredContent: {
      approvalId: 'apr-1',
      canResolveApproval: true,
      code: 'approval_pending',
      estimatedCredits: 4,
      nextStepUrl: 'https://app.genfeed.ai/publishing/approvals?approval=x',
      toolName: 'generate',
    },
  };

  function showApproval() {
    message('ui/notifications/tool-result', {
      ...approval,
      structuredContent: {
        ...approval.structuredContent,
        genfeedCards:
          withApprovalCard(approval).structuredContent?.genfeedCards,
      },
    });
  }

  function buttonNamed(name: string) {
    return [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(name),
    );
  }

  it('shows what is waiting and what it costs, even though the result is an error', () => {
    showApproval();

    const text = document.body.textContent ?? '';
    expect(document.querySelector('h2')?.textContent).toContain('Generate');
    expect(text).toContain('Pending approval');
    expect(text).toContain('4 credits');
    // Approving happens in the inbox, behind the review link.
    expect(buttonNamed('Approve')).toBeUndefined();
    expect(buttonNamed('Decline')).toBeDefined();
    expect(
      document.querySelector('a[aria-label="Review in Genfeed"]'),
    ).not.toBeNull();
  });

  it('declines in place and shows the outcome instead of the buttons', async () => {
    showApproval();
    buttonNamed('Decline')?.click();
    await vi.advanceTimersByTimeAsync(0);

    const call = vi
      .mocked(window.parent.postMessage)
      .mock.calls.map(
        ([data]) => data as { id?: number; method?: string; params?: unknown },
      )
      .find((data) => data.method === 'tools/call');
    expect(call?.params).toEqual({
      arguments: { approvalId: 'apr-1', decision: 'decline' },
      name: 'resolve_approval',
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        data: {
          jsonrpc: '2.0',
          id: call?.id,
          result: { content: [{ text: 'Approval declined.', type: 'text' }] },
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(document.body.textContent).toContain('Declined');
    expect(buttonNamed('Approve')).toBeUndefined();
  });

  describe('Approve', () => {
    const proof = 'proof-1';
    function showApprovable() {
      const content = { ...approval.structuredContent, canApproveInCard: true };
      message('ui/notifications/tool-result', {
        ...approval,
        _meta: { 'genfeed/cardApprovalProof': proof },
        structuredContent: {
          ...content,
          genfeedCards: withApprovalCard({
            ...approval,
            structuredContent: content,
          }).structuredContent?.genfeedCards,
        },
      });
    }
    function toolCall() {
      return vi
        .mocked(window.parent.postMessage)
        .mock.calls.map(
          ([data]) =>
            data as { id?: number; method?: string; params?: unknown },
        )
        .find((data) => data.method === 'tools/call');
    }
    function reply(id: number | undefined, result: object) {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          data: { jsonrpc: '2.0', id, result },
        }),
      );
    }

    it('shows workflow references and rejects through the host with the organization and proof', async () => {
      const approvalId = 'workflow:run-1:digest';
      message('ui/notifications/tool-result', {
        _meta: { 'genfeed/cardApprovalProof': proof },
        structuredContent: {
          genfeedCards: {
            layout: 'cards',
            title: 'Workflow run',
            cards: [
              {
                id: 'run-1',
                kind: 'summary',
                title: 'Review workflow run',
                organization: 'org-1',
                description: 'A rainy street',
                media: [
                  {
                    id: 'one',
                    kind: 'image',
                    url: 'https://cdn.genfeed.ai/street.jpg',
                  },
                ],
                actions: [
                  {
                    kind: 'resolve_approval',
                    approvalId,
                    decision: 'decline',
                    label: 'Reject',
                  },
                ],
              },
            ],
          },
        },
      });
      expect(document.body.textContent).toContain('A rainy street');
      expect(document.querySelector('img')?.src).toContain('street.jpg');
      buttonNamed('Reject')?.click();
      await vi.advanceTimersByTimeAsync(0);
      const call = toolCall();
      expect(call?.params).toEqual({
        name: 'answer_approval',
        arguments: {
          approvalId,
          decision: 'decline',
          organization: 'org-1',
          cardProof: proof,
        },
      });
      reply(call?.id, { content: [{ type: 'text', text: 'Stopped.' }] });
      await vi.advanceTimersByTimeAsync(0);
      expect(document.body.textContent).toContain('Rejected');
      expect(buttonNamed('Reject')).toBeUndefined();
    });

    it('shows Approve beside Decline only when the card can prove the click', () => {
      showApprovable();

      expect(buttonNamed('Approve')).toBeDefined();
      expect(buttonNamed('Decline')).toBeDefined();
    });

    it('sends the card proof with the approval and shows the outcome', async () => {
      showApprovable();
      buttonNamed('Approve')?.click();
      await vi.advanceTimersByTimeAsync(0);

      const call = toolCall();
      expect(call?.params).toEqual({
        arguments: {
          approvalId: 'apr-1',
          cardProof: proof,
          decision: 'approve',
        },
        name: 'answer_approval',
      });

      reply(call?.id, { content: [{ text: 'Scheduled.', type: 'text' }] });
      await vi.advanceTimersByTimeAsync(0);

      expect(document.body.textContent).toContain('Approved');
      expect(buttonNamed('Approve')).toBeUndefined();
      expect(buttonNamed('Decline')).toBeUndefined();
    });

    it('declines through the same tool, with the same proof', async () => {
      showApprovable();
      buttonNamed('Decline')?.click();
      await vi.advanceTimersByTimeAsync(0);

      expect(toolCall()?.params).toEqual({
        arguments: {
          approvalId: 'apr-1',
          cardProof: proof,
          decision: 'decline',
        },
        name: 'answer_approval',
      });
    });

    it('leaves the approval pending and says why when the approval is refused', async () => {
      showApprovable();
      buttonNamed('Approve')?.click();
      await vi.advanceTimersByTimeAsync(0);

      reply(toolCall()?.id, { ...approval });
      await vi.advanceTimersByTimeAsync(0);

      expect(document.body.textContent).not.toContain('Approved');
      expect(buttonNamed('Approve')).toBeDefined();
      expect(document.body.textContent).toContain('still waiting in Genfeed');
    });

    it('shows the answer, not live buttons, after the widget reloads when the host persists state', async () => {
      let widgetState: unknown = { unrelated: 'keep' };
      vi.stubGlobal('openai', {
        get widgetState() {
          return widgetState;
        },
        setWidgetState(value: unknown) {
          widgetState = value;
        },
      });
      showApprovable();
      buttonNamed('Approve')?.click();
      await vi.advanceTimersByTimeAsync(0);
      reply(toolCall()?.id, {
        content: [{ text: 'Scheduled.', type: 'text' }],
      });
      await vi.advanceTimersByTimeAsync(0);

      message('ui/resource-teardown', {});
      const script = cardResource().text.match(
        /<script>([\s\S]*?)<\/script>/,
      )?.[1];
      if (!script) throw new Error('Missing widget script');
      new Function(script)();
      showApprovable();

      expect(document.body.textContent).toContain('Approved');
      expect(buttonNamed('Approve')).toBeUndefined();
      expect(widgetState).toMatchObject({
        genfeedResolvedApprovals: { 'apr-1': 'approve' },
        unrelated: 'keep',
      });
    });

    it('waits past ten seconds while the host holds the call on its own confirm', async () => {
      showApprovable();
      buttonNamed('Approve')?.click();
      await vi.advanceTimersByTimeAsync(0);
      const call = toolCall();

      await vi.advanceTimersByTimeAsync(60_000);
      expect(document.body.textContent).not.toContain('Genfeed did not');

      reply(call?.id, { content: [{ text: 'Scheduled.', type: 'text' }] });
      await vi.advanceTimersByTimeAsync(0);

      expect(document.body.textContent).toContain('Approved');
    });

    it('says the outcome is unknown, not refused, when the host fails the call', async () => {
      showApprovable();
      buttonNamed('Approve')?.click();
      await vi.advanceTimersByTimeAsync(0);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          data: {
            jsonrpc: '2.0',
            id: toolCall()?.id,
            error: { code: -32000, message: 'User denied' },
          },
        }),
      );
      await vi.advanceTimersByTimeAsync(0);

      expect(document.body.textContent).toContain(
        'Check the review in Genfeed before answering again',
      );
      expect(document.body.textContent).not.toContain('Only the member');
    });

    it('says the card expired when its proof ran out', async () => {
      showApprovable();
      buttonNamed('Approve')?.click();
      await vi.advanceTimersByTimeAsync(0);

      reply(toolCall()?.id, {
        content: [{ text: 'This approval card expired.', type: 'text' }],
        isError: true,
        structuredContent: { code: 'approval_card_expired' },
      });
      await vi.advanceTimersByTimeAsync(0);

      expect(document.body.textContent).toContain('This card expired');
      expect(buttonNamed('Approve')).toBeDefined();
    });
  });

  it('declines in the organization the approval was queued in', async () => {
    const view = withApprovalCard(approval).structuredContent?.genfeedCards;
    message('ui/notifications/tool-result', {
      ...approval,
      structuredContent: {
        ...approval.structuredContent,
        genfeedCards: {
          ...view,
          cards: view?.cards.map((card) => ({
            ...card,
            organization: 'org-b',
          })),
        },
      },
    });
    buttonNamed('Decline')?.click();
    await vi.advanceTimersByTimeAsync(0);

    const call = vi
      .mocked(window.parent.postMessage)
      .mock.calls.map(([data]) => data as { method?: string; params?: unknown })
      .find((data) => data.method === 'tools/call');
    expect(call?.params).toEqual({
      arguments: {
        approvalId: 'apr-1',
        decision: 'decline',
        organization: 'org-b',
      },
      name: 'resolve_approval',
    });
  });
});

describe('follow-up feedback on a summary card', () => {
  const picks: AgentUiAction = {
    id: 'what-worked-feedback',
    items: [
      {
        id: 'post-1',
        platform: 'instagram',
        source: 'own',
        title: 'Three-step skincare reel',
        views: 48_200,
      },
      {
        id: 'post-2',
        platform: 'tiktok',
        source: 'own',
        title: 'Shelf restock',
        views: 900,
      },
    ],
    periodDays: 30,
    title: 'What worked',
    type: 'what_worked_card',
  };
  function showPicks() {
    message('ui/notifications/tool-result', {
      structuredContent: {
        genfeedCards: buildCardView('get_what_worked', {}, [picks]),
      },
    });
  }
  const pick = () =>
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[data-testid="listed-post"] button',
      ),
    ).find((button) => /use as reference/i.test(button.textContent ?? ''));

  it('marks the chosen action as sending, then accepted, and locks it', async () => {
    showPicks();
    expect(pick()?.textContent).toBe('Use as reference');
    pick()?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(pick()?.textContent).toBe('Use as reference · Sending…');
    expect(pick()?.getAttribute('aria-pressed')).toBe('true');
    expect(pick()?.disabled).toBe(true);
    reply(hostCalls('ui/message')[0]?.id, {});
    await vi.advanceTimersByTimeAsync(0);
    expect(pick()?.textContent).toBe('Use as reference · Accepted');
    expect(document.body.textContent).toContain('Accepted. Follow the next');
  });

  it('keeps "Use as reference" available after "Analyze" was accepted', async () => {
    const analyze = () =>
      Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          '[data-testid="listed-post"] button',
        ),
      ).find((button) => /analyze/i.test(button.textContent ?? ''));
    showPicks();
    analyze()?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(pick()?.disabled).toBe(true);
    reply(hostCalls('ui/message')[0]?.id, {});
    await vi.advanceTimersByTimeAsync(0);
    expect(analyze()?.disabled).toBe(true);
    expect(pick()?.disabled).toBe(false);

    pick()?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.stringify(hostCalls('ui/message')[1])).toContain(
      'as the reference',
    );
  });

  it('keeps the other posts as they were when one is picked', async () => {
    const others = () => [
      ...document
        .querySelectorAll('[data-testid="listed-post"]')[1]
        .querySelectorAll<HTMLButtonElement>('button'),
    ];
    showPicks();
    pick()?.click();
    await vi.advanceTimersByTimeAsync(0);
    reply(hostCalls('ui/message')[0]?.id, {});
    await vi.advanceTimersByTimeAsync(0);

    expect(pick()?.textContent).toBe('Use as reference · Accepted');
    expect(others().map((button) => button.textContent)).toEqual([
      'Use as reference',
      'Analyze',
    ]);
    expect(others().some((button) => button.disabled)).toBe(false);
  });

  it('offers retry on the chosen action when the host refuses it', async () => {
    showPicks();
    pick()?.click();
    await vi.advanceTimersByTimeAsync(0);
    reply(
      hostCalls('ui/message')[0]?.id,
      { code: -32603, message: 'Refused' },
      true,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(pick()?.textContent).toBe('Retry use as reference');
    expect(pick()?.disabled).toBe(false);
  });
});

describe('a list of posts opened after its links expired', () => {
  const signed = (path: string, expires: number) =>
    `https://cdn.genfeed.ai/ingredients/${path}?Expires=${expires}`;
  const show = (expires: number): AgentUiAction => ({
    id: `what-worked-${expires}`,
    items: [
      {
        author: {
          avatarUrl: signed('social-avatars/own', expires),
          handle: 'glow',
        },
        id: 'post-1',
        media: {
          ingredientId: 'ing-1',
          kind: 'video',
          url: signed('videos/reel', expires),
        },
        platform: 'instagram',
        source: 'own',
        title: 'Padel reel',
        views: 1552,
      },
      {
        author: { handle: 'creator' },
        id: 'out-7',
        multiple: 8.4,
        platform: 'tiktok',
        source: 'outlier',
        title: 'Morning routine',
      },
    ],
    periodDays: 30,
    title: 'What worked',
    type: 'what_worked_card',
  });
  const now = () => Math.floor(Date.now() / 1000);
  const toolResult = (action: AgentUiAction, isSeparate = false) => {
    const view = buildCardView('get_what_worked', {}, [action], {
      brandId: 'brand-1',
    });
    return {
      ...(isSeparate ? { _meta: { [SEPARATE_TOOLS_META_KEY]: true } } : {}),
      structuredContent: {
        genfeedCards: {
          ...view,
          cards: view?.cards.map((card) => ({
            ...card,
            organization: 'org-b',
          })),
        },
      },
    };
  };
  const video = () =>
    document.querySelector('[data-testid="listed-post"] video');
  const failVideo = async () => {
    video()?.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(10);
  };

  it('reads the posts again once and shows the freshly signed video', async () => {
    message('ui/notifications/tool-result', toolResult(show(now() - 60)));
    await vi.advanceTimersByTimeAsync(0);
    await failVideo();
    const [call, ...more] = hostCalls('tools/call');
    expect(more).toHaveLength(0);
    expect(call?.params).toEqual({
      arguments: {
        action: 'worked',
        input: { brandId: 'brand-1' },
        organization: 'org-b',
      },
      name: 'get_insights',
    });

    const later = now() + 900;
    reply(call?.id, toolResult(show(later)));
    await vi.advanceTimersByTimeAsync(0);
    expect(video()?.getAttribute('src')).toBe(signed('videos/reel', later));
    await failVideo();
    expect(video()).toBeNull();
    expect(hostCalls('tools/call')).toHaveLength(1);
  });

  it('reads the posts again when only an avatar fails to load', async () => {
    // jsdom never loads images; this one always fails.
    vi.stubGlobal(
      'Image',
      class extends EventTarget {
        complete = false;
        set src(_url: string) {
          queueMicrotask(() => this.dispatchEvent(new Event('error')));
        }
      },
    );
    message('ui/notifications/tool-result', toolResult(show(now() - 60)));
    await vi.advanceTimersByTimeAsync(10);
    expect(hostCalls('tools/call')).toHaveLength(1);
  });

  it('reads nothing again while the links still work', async () => {
    message('ui/notifications/tool-result', toolResult(show(now() + 900)));
    await vi.advanceTimersByTimeAsync(0);
    expect(video()).not.toBeNull();
    expect(hostCalls('tools/call')).toHaveLength(0);
  });

  it('keeps the posts readable when they cannot be read again', async () => {
    message('ui/notifications/tool-result', toolResult(show(now() - 60)));
    await vi.advanceTimersByTimeAsync(0);
    await failVideo();
    reply(hostCalls('tools/call')[0]?.id, { message: 'Refused' }, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.textContent).toContain('Padel reel');
    expect(hostCalls('tools/call')).toHaveLength(1);
  });

  it('calls the separate tool where operations have their own names', async () => {
    message('ui/notifications/tool-result', toolResult(show(now() - 60), true));
    await vi.advanceTimersByTimeAsync(0);
    await failVideo();
    expect(hostCalls('tools/call')[0]?.params).toEqual({
      arguments: { brandId: 'brand-1', organization: 'org-b' },
      name: 'get_what_worked',
    });
  });

  it('puts the posts of others under their own heading', () => {
    message('ui/notifications/tool-result', toolResult(show(now() + 900)));
    const sections = [...document.querySelectorAll('section')].filter(
      (section) => section.querySelector('[data-testid="listed-post"]'),
    );
    expect(
      sections.map((section) => section.querySelector('h3')?.textContent),
    ).toEqual([
      'Your best posts, last 30 days',
      'Other creators, far above their usual views',
    ]);
    expect(sections[0].textContent).toContain('Padel reel');
    expect(sections[1].textContent).toContain('Morning routine');
  });
});

describe('an outlier shown as a post', () => {
  const coverUrl = 'https://p16-sign.tiktokcdn.com/cover.jpeg';
  const cover = () =>
    document.querySelector<HTMLImageElement>(`img[src="${coverUrl}"]`);
  beforeEach(() => {
    message('ui/notifications/tool-result', {
      structuredContent: {
        genfeedCards: buildCardView('get_what_worked', {}, [
          {
            id: 'what-worked-post',
            items: [
              {
                author: { handle: 'creator' },
                coverUrl,
                id: 'out-7',
                likes: 61_000,
                multiple: 8.4,
                platform: 'tiktok',
                source: 'outlier',
                title: 'Morning routine',
                views: 910_000,
              },
            ],
            periodDays: 30,
            title: 'What worked',
            type: 'what_worked_card',
          },
        ]),
      },
    });
  });

  it('shows its cover, creator and numbers', () => {
    const post = document.querySelector('[data-testid="listed-post"]');
    expect(cover()).not.toBeNull();
    expect(post?.textContent).toContain('creator');
    expect(post?.textContent).toContain('TikTok');
    expect(post?.textContent).not.toContain('Your Account');
    expect(post?.textContent).toContain('Morning routine');
    expect(post?.textContent).toContain('8.4xtheir usual views');
    expect(post?.textContent).toContain('910.0kviews');
    expect(post?.textContent).toContain('61.0klikes');
    expect(post?.textContent).not.toMatch(/unavailable|undefined|NaN/i);
    expect(post?.textContent).toContain('Analyze');
  });

  it('falls back to the text once the cover link has expired', async () => {
    cover()?.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(0);
    expect(cover()).toBeNull();
    expect(
      document.querySelector('[data-testid="listed-post"]')?.textContent,
    ).toContain('Morning routine');
    expect(document.body.textContent).not.toContain('Unable to load');
    expect(document.body.textContent).not.toMatch(
      /media required|attach media/i,
    );
  });
});

describe('follow-ups on a finished result', () => {
  // The pick first, the equal-width row next, the paid one as a quiet link.
  const FOLLOW_UP_LABELS = [
    'Use this',
    'Animate',
    'Save draft',
    'Make variations',
  ];
  const image = {
    id: 'asset-1',
    kind: 'image',
    status: 'completed',
    title: 'Hero image',
    url: 'https://cdn.genfeed.ai/hero.png',
  };

  function followUpButtons() {
    return [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[data-testid="follow-ups"] button',
      ),
    ];
  }

  it('shows the follow-ups under a finished image', () => {
    result('generate', image);

    expect(followUpButtons().map((button) => button.textContent)).toEqual(
      FOLLOW_UP_LABELS,
    );
  });

  it('leaves out animate under a finished video', () => {
    result('generate', {
      ...image,
      kind: 'video',
      url: 'https://cdn.genfeed.ai/hero.mp4',
    });

    expect(followUpButtons().map((button) => button.textContent)).toEqual([
      'Use this',
      'Save draft',
      'Make variations',
    ]);
  });

  it('shows none while the job is still running', () => {
    result('generate', {
      category: 'VIDEO',
      id: 'job-1',
      progress: 40,
      status: 'PROCESSING',
    });

    expect(followUpButtons()).toHaveLength(0);
  });

  it('sends a button as the person, with the approval card ahead of any scheduling', async () => {
    result('generate', image);

    followUpButtons()
      .find((button) => button.textContent === 'Use this')
      ?.click();
    await vi.advanceTimersByTimeAsync(0);

    const call = vi
      .mocked(window.parent.postMessage)
      .mock.calls.map(
        ([data]) => data as { id?: number; method?: string; params?: unknown },
      )
      .find((data) => data.method === 'ui/message');
    expect(call?.params).toMatchObject({
      content: [
        {
          text: expect.stringContaining('asset-1'),
          type: 'text',
        },
      ],
      role: 'user',
    });
    expect(JSON.stringify(call?.params)).toContain('approval card');
    expect(JSON.stringify(call?.params)).toContain(
      'Do not schedule anything until I approve',
    );
  });

  it('offers retry in place when the host refuses a follow-up', async () => {
    result('generate', image);

    followUpButtons()
      .find((button) => button.textContent === 'Make variations')
      ?.click();
    await vi.advanceTimersByTimeAsync(0);
    const call = vi
      .mocked(window.parent.postMessage)
      .mock.calls.map(([data]) => data as { id?: number; method?: string })
      .find((data) => data.method === 'ui/message');
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        data: {
          jsonrpc: '2.0',
          id: call?.id,
          error: { code: -32601, message: 'Method not supported' },
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'Request was not accepted',
    );
    expect(
      followUpButtons().find((button) =>
        button.textContent?.includes('make variations'),
      )?.textContent,
    ).toBe('Retry make variations');
  });
});

describe('versions review', () => {
  const versionsView = (versions: AgentVersionTile[]) =>
    buildCardView('show_versions', {}, [
      {
        type: 'versions_card',
        id: 'versions-example-r1',
        briefId: 'example',
        rounds: 1,
        title: 'Versions',
        versions,
      },
    ]);
  const ready = {
    assetId: 'ready-video',
    assetKind: 'video',
    id: 'v1',
    label: 'Version 1',
    round: 1,
    status: 'ready',
    url: 'https://cdn.genfeed.ai/version.mp4',
  } satisfies AgentVersionTile;
  const pending = {
    assetId: 'pending-image',
    assetKind: 'image',
    id: 'v2',
    label: 'Version 2',
    round: 1,
    status: 'processing',
  } satisfies AgentVersionTile;
  const picker = () => [
    ...document.querySelectorAll<HTMLButtonElement>('fieldset button'),
  ];

  it('reviews one version at a time in a split card with an aligned button row', () => {
    message('ui/notifications/tool-result', {
      structuredContent: { genfeedCards: versionsView([ready, pending]) },
    });

    expect(
      document.querySelectorAll('[data-testid="version-review"]'),
    ).toHaveLength(1);
    expect(document.querySelector('video')?.getAttribute('src')).toBe(
      'https://cdn.genfeed.ai/version.mp4',
    );
    expect(picker().map((button) => button.textContent)).toEqual([
      'Version 1',
      'Version 2 Generating',
    ]);
    expect(
      picker().map((button) => button.getAttribute('aria-pressed')),
    ).toEqual(['true', 'false']);
    expect(
      [...document.querySelectorAll('[data-testid="follow-ups"] button')].map(
        (button) => button.textContent,
      ),
    ).toEqual(['Use this', 'Save draft', 'Make variations']);
    expect(document.body.textContent).toContain('2 versions');
    expect(document.body.textContent).toContain('Generate more');
  });

  it('shows round and on-brand once in the version review', () => {
    message('ui/notifications/tool-result', {
      structuredContent: {
        genfeedCards: versionsView([
          {
            ...ready,
            onBrand: {
              brandMode: 'approved_brand',
              kitRevision: 9,
              rulesApplied: ['core-baseline'],
            },
          },
        ]),
      },
    });

    const text = document.querySelector(
      '[data-testid="version-review"]',
    )?.textContent;
    expect(text?.match(/Round/g)).toHaveLength(1);
    expect(text?.match(/On brand/g)).toHaveLength(1);
  });

  it('shows no picker for a single version', () => {
    message('ui/notifications/tool-result', {
      structuredContent: { genfeedCards: versionsView([ready]) },
    });

    expect(picker()).toHaveLength(0);
    expect(document.body.textContent).toContain('1 version');
  });

  it('replaces a pending version with its media without allowing early acceptance', async () => {
    message('ui/notifications/tool-result', {
      structuredContent: { genfeedCards: versionsView([ready, pending]) },
    });
    picker()[1]?.click();
    await vi.advanceTimersByTimeAsync(0);

    const review = document.querySelector('[data-testid="version-review"]');
    expect(review?.textContent).toContain('Version 2');
    expect(review?.querySelector('[data-testid="follow-ups"]')).toBeNull();
    expect(review?.querySelector('video')).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(hostCalls('tools/call').at(-1)?.params).toEqual({
      name: 'check_job',
      arguments: { action: 'job', input: { jobId: 'pending-image' } },
    });
    reply(hostCalls('tools/call').at(-1)?.id, {
      structuredContent: {
        genfeedCards: buildCardView('get_job_status', {
          id: 'pending-image',
          category: 'IMAGE',
          status: 'COMPLETED',
          url: 'https://cdn.genfeed.ai/version.png',
        }),
      },
    });
    await vi.advanceTimersByTimeAsync(0);

    const done = document.querySelector('[data-testid="version-review"]');
    expect(done?.querySelector('h2')?.textContent).toContain('Version 2');
    expect(done?.querySelector('img')?.getAttribute('src')).toBe(
      'https://cdn.genfeed.ai/version.png',
    );
    expect(
      done?.querySelector('[data-testid="follow-ups"]')?.textContent,
    ).toContain('Use this');
    expect(picker()[1]?.textContent).toBe('Version 2');
    picker()[0]?.click();
    await vi.advanceTimersByTimeAsync(0);
    picker()[1]?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(
      document
        .querySelector('[data-testid="version-review"] img')
        ?.getAttribute('src'),
    ).toBe('https://cdn.genfeed.ai/version.png');
    await vi.advanceTimersByTimeAsync(15000);
    expect(hostCalls('tools/call')).toHaveLength(1);
  });

  describe('a file that will not show', () => {
    const generated = {
      assetId: 'generated-image',
      assetKind: 'image',
      id: 'v1',
      label: 'Version 1',
      round: 1,
      status: 'ready',
      url: 'https://cdn.genfeed.ai/expired.png?Expires=1',
    } satisfies AgentVersionTile;
    const statusOf = (url?: string, status = 'GENERATED') =>
      buildCardView('get_job_status', {
        id: 'generated-image',
        category: 'IMAGE',
        status,
        ...(url ? { url } : {}),
      });
    const showGenerated = async () => {
      message('ui/notifications/tool-result', {
        structuredContent: { genfeedCards: versionsView([generated]) },
      });
      document
        .querySelector('[data-testid="version-review"] img')
        ?.dispatchEvent(new Event('error'));
      await vi.advanceTimersByTimeAsync(0);
    };

    it('signs the preview again when its link has expired', async () => {
      await showGenerated();
      expect(hostCalls('tools/call').at(-1)?.params).toEqual({
        name: 'check_job',
        arguments: { action: 'job', input: { jobId: 'generated-image' } },
      });
      reply(hostCalls('tools/call').at(-1)?.id, {
        structuredContent: {
          genfeedCards: statusOf('https://cdn.genfeed.ai/fresh.png?Expires=2'),
        },
      });
      await vi.advanceTimersByTimeAsync(0);

      const review = document.querySelector('[data-testid="version-review"]');
      expect(review?.querySelector('img')?.getAttribute('src')).toBe(
        'https://cdn.genfeed.ai/fresh.png?Expires=2',
      );
      expect(review?.querySelector('.notice')).toBeNull();
      expect(review?.textContent).toContain('Generated');
      expect(review?.querySelector('h2')?.textContent).toBe('Version 1');
    });

    it('says the preview is unavailable, not that no file was produced, when a fresh link fails too', async () => {
      await showGenerated();
      reply(hostCalls('tools/call').at(-1)?.id, {
        structuredContent: { genfeedCards: statusOf(generated.url) },
      });
      await vi.advanceTimersByTimeAsync(0);

      const review = document.querySelector('[data-testid="version-review"]');
      expect(review?.textContent).toContain('The preview could not load');
      expect(review?.textContent).toContain('Preview unavailable');
      expect(review?.textContent).not.toContain('No file was produced');
      expect(review?.textContent).not.toContain('Generated');
      const reload = [...(review?.querySelectorAll('button') ?? [])].find(
        (button) => button.textContent === 'Reload preview',
      );
      reload?.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(hostCalls('tools/call')).toHaveLength(2);
      reply(hostCalls('tools/call').at(-1)?.id, {
        structuredContent: {
          genfeedCards: statusOf('https://cdn.genfeed.ai/later.png?Expires=3'),
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(
        document
          .querySelector('[data-testid="version-review"] img')
          ?.getAttribute('src'),
      ).toBe('https://cdn.genfeed.ai/later.png?Expires=3');
    });

    it('does not label a finished version Generated when it has no file', async () => {
      message('ui/notifications/tool-result', {
        structuredContent: {
          genfeedCards: versionsView([{ ...generated, url: undefined }]),
        },
      });
      await vi.advanceTimersByTimeAsync(5000);
      reply(hostCalls('tools/call').at(-1)?.id, {
        structuredContent: { genfeedCards: statusOf() },
      });
      await vi.advanceTimersByTimeAsync(0);

      const review = document.querySelector('[data-testid="version-review"]');
      expect(review?.textContent).toContain('No preview is available');
      expect(review?.textContent).toContain('Preview unavailable');
      expect(review?.textContent).not.toContain('Generated');
      expect(review?.textContent).not.toContain('No file was produced');
    });

    it('keeps saying no file was produced when the job itself failed', async () => {
      message('ui/notifications/tool-result', {
        structuredContent: {
          genfeedCards: versionsView([{ ...generated, status: 'failed' }]),
        },
      });
      const review = document.querySelector('[data-testid="version-review"]');
      expect(review?.textContent).toContain('No file was produced');
    });
  });
});

it('plays ready versions inline and replaces a pending version without allowing early acceptance', async () => {
  const view = buildCardView('show_versions', {}, [
    {
      type: 'versions_card',
      id: 'versions-example-r1',
      briefId: 'example',
      rounds: 1,
      title: 'Versions',
      versions: [
        {
          assetId: 'ready-video',
          assetKind: 'video',
          id: 'v1',
          label: 'Version 1',
          round: 1,
          status: 'ready',
          url: 'https://cdn.genfeed.ai/version.mp4',
        },
        {
          assetId: 'pending-image',
          assetKind: 'image',
          id: 'v2',
          label: 'Version 2',
          round: 1,
          status: 'processing',
        },
      ],
    },
  ]);
  message('ui/notifications/tool-result', {
    structuredContent: { genfeedCards: view },
  });
  expect(document.querySelector('video')?.getAttribute('src')).toBe(
    'https://cdn.genfeed.ai/version.mp4',
  );
  document.querySelectorAll<HTMLButtonElement>('fieldset button')[1]?.click();
  await vi.advanceTimersByTimeAsync(0);
  const pending = document.querySelector('[data-testid="version-review"]');
  expect(pending?.textContent).toContain('Version 2');
  expect(pending?.querySelector('[data-testid="follow-ups"]')).toBeNull();
  expect(document.querySelectorAll('[data-testid="follow-ups"]')).toHaveLength(
    0,
  );
  await vi.advanceTimersByTimeAsync(5000);
  expect(hostCalls('tools/call').at(-1)?.params).toEqual({
    name: 'check_job',
    arguments: { action: 'job', input: { jobId: 'pending-image' } },
  });
  reply(hostCalls('tools/call').at(-1)?.id, {
    structuredContent: {
      genfeedCards: buildCardView('get_job_status', {
        id: 'pending-image',
        category: 'IMAGE',
        status: 'COMPLETED',
        url: 'https://cdn.genfeed.ai/version.png',
      }),
    },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(pending?.querySelector('h2')?.textContent).toContain('Version 2');
  expect(pending?.querySelector('img')?.getAttribute('src')).toBe(
    'https://cdn.genfeed.ai/version.png',
  );
  expect(
    pending?.querySelector('[data-testid="follow-ups"]')?.textContent,
  ).toContain('Use this');
  await vi.advanceTimersByTimeAsync(15000);
  expect(hostCalls('tools/call')).toHaveLength(1);
});

describe('the scheduling review card (#13003)', () => {
  function reviewResult(count: number, media: object[] = []) {
    return withApprovalCard({
      content: [],
      isError: true,
      structuredContent: {
        approvalId: 'apr-review',
        approvalStatus: 'PENDING',
        batch: {
          invalid: [],
          isApprovableHere: true,
          posts: Array.from({ length: count }, (_, index) => ({
            accountHandle: 'acme',
            accountLabel: 'Acme',
            channels: [
              {
                accountHandle: 'acme',
                accountLabel: 'Acme',
                platform: 'linkedin',
                scheduledAt: '2026-12-20T10:00:00.000Z',
                text: `Caption ${index + 1}`,
                timezone: 'UTC',
              },
              {
                accountHandle: null,
                accountLabel: 'Acme Page',
                platform: 'facebook',
                scheduledAt: '2026-12-20T10:00:00.000Z',
                text: `Facebook caption ${index + 1}`,
                timezone: 'UTC',
              },
            ],
            index,
            media,
            platform: 'linkedin',
            scheduledAt: '2026-12-20T10:00:00.000Z',
            text: `Caption ${index + 1}`,
            timezone: 'UTC',
            title: `Post ${index + 1}`,
          })),
          total: count,
        },
        canApproveInCard: true,
        code: 'approval_pending',
        nextStepUrl: 'https://app.genfeed.ai/acme/main/publishing/approvals',
        scheduleReview: {
          details: Array.from({ length: count }, (_, index) => ({
            channels: ['linkedin', 'facebook'],
            index,
            settings: [],
          })),
          isBatch: count > 1,
        },
        toolName: 'create_scheduled_release',
      },
    });
  }

  it.each([
    ['ui/message', () => reviewResult(1)],
    [
      'ui/update-model-context',
      () => toSeparateToolResult(reviewResult(1), 'schedule_post'),
    ],
  ])(
    'tells the model the outcome of the review with %s',
    async (method, shown) => {
      message('ui/notifications/tool-result', shown());
      [...document.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === 'Reject')
        ?.click();
      await vi.advanceTimersByTimeAsync(0);
      reply(hostCalls('tools/call').at(-1)?.id, { content: [] });
      await vi.advanceTimersByTimeAsync(0);

      const told = ['ui/message', 'ui/update-model-context'].flatMap((name) =>
        hostCalls(name).map((call) => [name, JSON.stringify(call.params)]),
      );
      expect(told).toEqual([
        [method, expect.stringContaining('Do not schedule these posts')],
      ]);
    },
  );

  it('drops the text that asks for an approval once the posts are rejected', async () => {
    message('ui/notifications/tool-result', reviewResult(1));
    expect(document.body.textContent).toContain(
      'Nothing is scheduled until you approve',
    );

    [...document.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Reject')
      ?.click();
    await vi.advanceTimersByTimeAsync(0);
    reply(hostCalls('tools/call').at(-1)?.id, { content: [] });
    await vi.advanceTimersByTimeAsync(0);

    expect(document.body.textContent).toContain('Rejected');
    expect(document.body.textContent).toContain('Caption 1');
    expect(document.body.textContent).not.toContain('until you approve');
  });

  it('keeps every post and the Approve of a full batch, past the usual card count', () => {
    message('ui/notifications/tool-result', reviewResult(50));

    expect(document.body.textContent).toContain('Post 50');
    expect(document.body.textContent).not.toContain('Page 1 of');
    expect(document.body.textContent).toContain('Approve & schedule 50');
  });

  it('never cuts a caption the person is about to approve', () => {
    overflowText();
    message('ui/notifications/tool-result', reviewResult(1));
    expect(document.body.textContent).toContain('Caption 1');
    expect(document.querySelector('#cards .line-clamp-8')).toBeNull();
    expect(readMoreButton()).toBeUndefined();
  });

  it('shows each channel with its own account and caption', () => {
    message('ui/notifications/tool-result', reviewResult(1));

    expect(document.body.textContent).toContain('linkedin · @acme');
    expect(document.body.textContent).toContain('facebook · Acme Page');
    expect(document.body.textContent).toContain('Facebook caption 1');
  });

  it('stacks the cards in one column, with the status and buttons once below the posts (#13296)', () => {
    message('ui/notifications/tool-result', reviewResult(2));

    const cards = document.querySelector('#cards');
    expect(cards?.classList.contains('grid-cols-1')).toBe(true);
    expect(cards?.className).not.toContain('auto-fit');
    expect(document.body.textContent?.match(/Pending approval/g)).toHaveLength(
      1,
    );
    const closing = cards?.lastElementChild;
    expect(closing?.textContent).toContain('Pending approval');
    for (const label of ['Approve & schedule 2', 'Request changes', 'Reject']) {
      const buttons = [...document.querySelectorAll('button')].filter(
        (button) => button.textContent?.trim() === label,
      );
      expect(buttons).toHaveLength(1);
      expect(closing?.contains(buttons[0])).toBe(true);
    }
  });

  it('shows all six LinkedIn slides before the person approves (#13296)', () => {
    const slides = Array.from({ length: 6 }, (_, order) => ({
      assetId: `slide-${order}`,
      kind: 'image',
      order,
      url: `https://cdn.genfeed.ai/slide-${order}.png?Signature=abc`,
    }));
    message('ui/notifications/tool-result', reviewResult(1, slides));

    const sources = [...document.querySelectorAll('#cards img')].map((image) =>
      image.getAttribute('src'),
    );
    expect(sources).toEqual(slides.map((slide) => slide.url));
    expect(document.body.textContent).not.toContain('more not shown');
    expect(document.body.textContent).not.toContain(
      'Attachment preview unavailable',
    );
  });
});

describe('media card prompt details and mixed grid alignment', () => {
  const longStructuredScene = `${'Quiet modern studio office with natural daylight across concrete walls. '.repeat(12)}End of detailed scene.`;
  const longPlainPrompt =
    'A warm editorial flat-lay of a smartphone reviewing a scheduled post checklist on a clean cream desk with soft morning shadows, gentle orange accents, and crisp vector typography throughout the composition.';
  const shortPrompt = 'Clean product tip graphic';

  it('keeps structured prompts out of inline media cards while preserving unrelated metadata and opening an accessible prompt dialog', async () => {
    const assetId = '3f2b8c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
    result('get_job_status', {
      category: 'IMAGE',
      generationHarness: {
        autoModel: { prioritize: 'cost', reasons: ['priority'] },
        structuredPrompt: {
          action: 'Pausing mid-review before publishing',
          assetType: 'image',
          avoid: ['clutter', 'watermark'],
          intent: 'Show the confidence and relief of a marketer',
          scene: longStructuredScene,
          subject: 'A composed woman in a charcoal blazer',
        },
        vocabulary: [{ heard: 'from above', termId: 'high-angle-shot' }],
      },
      id: assetId,
      label: 'Marketer portrait',
      status: 'GENERATED',
      url: 'https://cdn.genfeed.ai/marketer.png',
    });

    const card = document.querySelector<HTMLElement>('article.media-card');
    expect(card).not.toBeNull();
    // Structured prompt sections are not printed inline on the card.
    expect(card?.textContent).not.toContain(
      'Show the confidence and relief of a marketer',
    );
    expect(card?.textContent).not.toContain(
      'A composed woman in a charcoal blazer',
    );
    expect(card?.textContent).not.toContain(longStructuredScene);
    // Unrelated metadata remains visible on the card.
    expect(card?.textContent).toContain('Production terms');
    expect(card?.textContent).toContain('Why Auto chose this model');
    expect(card?.textContent).toContain('best fit for lowest cost');

    // Compact accessible View prompt button opens the dialog with full sections.
    const promptButton = card?.querySelector<HTMLButtonElement>(
      'button[aria-label="View prompt for Marketer portrait"]',
    );
    expect(promptButton).not.toBeNull();
    promptButton?.click();
    await vi.advanceTimersByTimeAsync(0);

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.textContent).toContain('Marketer portrait prompt');
    expect(dialog?.textContent).toContain('Intent');
    expect(dialog?.textContent).toContain(
      'Show the confidence and relief of a marketer',
    );
    expect(dialog?.textContent).toContain('Subject');
    expect(dialog?.textContent).toContain(
      'A composed woman in a charcoal blazer',
    );
    expect(dialog?.textContent).toContain('Scene');
    expect(dialog?.textContent).toContain(longStructuredScene);
    expect(dialog?.textContent).toContain('Avoid');
    expect(dialog?.textContent).toContain('clutter, watermark');

    // Escape closes the dialog and restores focus to the trigger.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(promptButton);
  });

  it('includes complete structured prompt details inside the expanded image modal', async () => {
    const assetId = '4f2b8c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5e';
    result('get_job_status', {
      category: 'IMAGE',
      generationHarness: {
        structuredPrompt: {
          assetType: 'image',
          intent: 'Highlight calm review confidence',
          scene: longStructuredScene,
          subject: 'Marketer at studio desk',
        },
      },
      id: assetId,
      label: 'Studio review',
      status: 'GENERATED',
      url: 'https://cdn.genfeed.ai/studio-review.png',
    });

    const zoom = document.querySelector<HTMLButtonElement>('button.zoom');
    zoom?.click();
    await vi.advanceTimersByTimeAsync(0);

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.querySelector('img')?.getAttribute('src')).toBe(
      'https://cdn.genfeed.ai/studio-review.png',
    );
    expect(dialog?.textContent).toContain('Highlight calm review confidence');
    expect(dialog?.textContent).toContain(longStructuredScene);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(zoom);
  });

  it('keeps actions aligned across a mixed grid with long structured, long plain, short, and absent prompts', async () => {
    result('get_assets', {
      assets: [
        {
          category: 'IMAGE',
          generationHarness: {
            structuredPrompt: {
              action: 'Reviewing campaign posts',
              assetType: 'image',
              intent: 'Show relief before publishing',
              scene: longStructuredScene,
              subject: 'Composed marketer',
            },
          },
          id: '11111111-1111-4111-8111-111111111111',
          label: 'Structured card',
          status: 'GENERATED',
          url: 'https://cdn.genfeed.ai/structured.png',
        },
        {
          category: 'IMAGE',
          id: '22222222-2222-4222-8222-222222222222',
          label: 'Long plain card',
          prompt: longPlainPrompt,
          status: 'GENERATED',
          url: 'https://cdn.genfeed.ai/long-plain.png',
        },
        {
          category: 'IMAGE',
          id: '33333333-3333-4333-8333-333333333333',
          label: 'Short card',
          prompt: shortPrompt,
          status: 'GENERATED',
          url: 'https://cdn.genfeed.ai/short.png',
        },
        {
          category: 'IMAGE',
          id: '44444444-4444-4444-8444-444444444444',
          label: 'No prompt card',
          status: 'GENERATED',
          url: 'https://cdn.genfeed.ai/absent.png',
        },
      ],
    });

    const cards = [
      ...document.querySelectorAll<HTMLElement>('article.media-card'),
    ];
    expect(cards).toHaveLength(4);

    // Every media card stretches as a flex column and pins follow-up actions to the bottom.
    for (const card of cards) {
      expect(card.classList.contains('flex')).toBe(true);
      expect(card.classList.contains('flex-col')).toBe(true);
      const previewCard = card.querySelector<HTMLElement>(
        '[data-testid="preview-card"]',
      );
      expect(previewCard?.classList.contains('h-full')).toBe(true);
    }

    // Structured card hides prompt inline and exposes View prompt.
    expect(cards[0].textContent).not.toContain('Show relief before publishing');
    expect(
      cards[0].querySelector(
        'button[aria-label="View prompt for Structured card"]',
      ),
    ).not.toBeNull();

    // Long plain prompt card clamps inline text and exposes View prompt with full text.
    expect(cards[1].querySelector('.line-clamp-2')?.textContent).toBe(
      longPlainPrompt,
    );
    const longPlainTrigger = cards[1].querySelector<HTMLButtonElement>(
      'button[aria-label="View prompt for Long plain card"]',
    );
    expect(longPlainTrigger).not.toBeNull();
    longPlainTrigger?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      longPlainPrompt,
    );
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(longPlainTrigger);

    // Short prompt card renders inline without a redundant View prompt button.
    expect(cards[2].textContent).toContain(shortPrompt);
    expect(
      cards[2].querySelector('button[aria-label="View prompt for Short card"]'),
    ).toBeNull();

    // Absent prompt card has neither description nor View prompt button.
    expect(cards[3].querySelector('.line-clamp-2')).toBeNull();
    expect(
      cards[3].querySelector(
        'button[aria-label="View prompt for No prompt card"]',
      ),
    ).toBeNull();
  });

  it('pins follow-up actions to the bottom across mixed generated cards and supports video prompt dialogs', async () => {
    result('generate', {
      images: [
        {
          category: 'IMAGE',
          generationHarness: {
            structuredPrompt: {
              assetType: 'image',
              intent: 'Hero shot',
              subject: 'Product on pedestal',
            },
          },
          id: '55555555-5555-4555-8555-555555555555',
          label: 'With structured prompt',
          status: 'GENERATED',
          url: 'https://cdn.genfeed.ai/a.png',
        },
        {
          category: 'IMAGE',
          id: '66666666-6666-4666-8666-666666666666',
          label: 'Without prompt',
          status: 'GENERATED',
          url: 'https://cdn.genfeed.ai/b.png',
        },
      ],
    });

    const followUpContainers = [
      ...document.querySelectorAll<HTMLElement>('[data-testid="follow-ups"]'),
    ];
    expect(followUpContainers).toHaveLength(2);
    for (const container of followUpContainers) {
      expect(container.parentElement?.classList.contains('mt-auto')).toBe(true);
    }

    // Video cards (no image lightbox) still open the View prompt dialog.
    result('get_job_status', {
      category: 'VIDEO',
      generationHarness: {
        structuredPrompt: {
          assetType: 'video',
          cameraMovement: 'gentle sway',
          subject: 'A creator in a studio',
        },
      },
      id: '77777777-7777-4777-8777-777777777777',
      label: 'Creator clip',
      status: 'GENERATED',
      url: 'https://cdn.genfeed.ai/clip.mp4',
    });

    const videoPromptTrigger = document.querySelector<HTMLButtonElement>(
      'button[aria-label="View prompt for Creator clip"]',
    );
    expect(videoPromptTrigger).not.toBeNull();
    expect(
      document.querySelector('article.media-card')?.textContent,
    ).not.toContain('gentle sway');
    videoPromptTrigger?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      'gentle sway',
    );
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(videoPromptTrigger);
  });
});

describe('cards where a card cannot send a message', () => {
  const separate = { [SEPARATE_TOOLS_META_KEY]: true };
  function show(view: unknown, _meta: Record<string, unknown> = separate) {
    message('ui/notifications/tool-result', {
      structuredContent: { genfeedCards: view },
      _meta,
    });
  }
  const labels = () =>
    [...document.querySelectorAll('button')].map((node) => node.textContent);

  function planBrief() {
    return buildCardView('propose_brief', {}, [
      {
        brandRules: [],
        briefId: 'brief_ab12',
        format: 'video',
        hook: 'Stop scrolling',
        id: 'brief-brief_ab12',
        scenes: [
          { description: 'The clay', id: 's1', title: 'Clay' },
          { description: 'The kiln', id: 's2', title: 'Kiln' },
        ],
        title: 'Brief',
        type: 'brief_card',
        versionCount: 1,
      },
    ]);
  }

  it('offers the shot plan and the edit of a brief as replies', async () => {
    show(planBrief());
    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.textContent).toContain(
      '“Plan the shots with Genfeed”',
    );
    expect(document.body.textContent).toContain('“Change this Genfeed brief”');
    expect(labels()).not.toContain('Plan the shots');
    expect(labels()).not.toContain('Edit brief');
  });

  it('keeps the buttons on the other endpoints', async () => {
    show(planBrief(), {});
    await vi.advanceTimersByTimeAsync(0);
    expect(labels()).toContain('Plan the shots');
    expect(document.querySelector('[data-testid="reply-hint"]')).toBeNull();
  });

  it('names a brand to reply with instead of select buttons', async () => {
    show({
      cards: ['Acme', 'Beta'].map((title, index) => ({
        actions: [
          { brandId: `brand-${index}`, kind: 'select_brand', label: 'Select' },
        ],
        date: '',
        description: '',
        id: `brand-${index}`,
        kind: 'summary',
        platform: '',
        status: '',
        title,
      })),
      layout: 'cards',
      title: 'Brands',
      total: 2,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.textContent).toContain('“Use the brand Acme”');
    expect(labels()).not.toContain('Select');
  });

  it('tells which result a reply is about', async () => {
    show({
      cards: [
        {
          actions: [
            { kind: 'follow_up', label: 'Use as reference', prompt: 'Use it' },
          ],
          date: '',
          description: '',
          id: 'post-1',
          kind: 'summary',
          platform: '',
          status: '',
          title: 'Night shift',
        },
      ],
      layout: 'cards',
      title: 'What worked',
      total: 1,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.textContent).toContain(
      '“Genfeed: use as reference, Night shift”',
    );
    expect(labels()).not.toContain('Use as reference');
  });

  it('offers the next steps of a version, and more versions, as replies', async () => {
    show(
      buildCardView('show_versions', {}, [
        {
          briefId: 'brief_ab12',
          id: 'versions-brief_ab12-r1',
          rounds: 1,
          title: 'Versions',
          type: 'versions_card',
          versions: [
            {
              assetId: 'ready-video',
              assetKind: 'video',
              id: 'v1',
              label: 'Version 1',
              round: 1,
              status: 'ready',
              url: 'https://cdn.genfeed.ai/version.mp4',
            },
          ],
        },
      ]),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.textContent).toContain(
      '“Genfeed: use this, Version 1”',
    );
    expect(document.body.textContent).toContain('“Genfeed: generate more”');
    expect(labels()).not.toContain('Use this');
    expect(labels()).not.toContain('Generate more');
  });

  it('names a model to reply with instead of model buttons', async () => {
    show(
      buildCardView(
        'get_generation_options',
        {
          models: [
            { key: 'google/veo-3', label: 'Veo 3', type: 'video' },
            { key: 'kwaivgi/kling-v4-flash', label: 'Kling 4', type: 'video' },
          ],
        },
        [],
        { type: 'video' },
      ),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.textContent).toContain('“Genfeed: use Veo 3”');
    expect(document.querySelector('button[aria-label="Use Veo 3"]')).toBeNull();
  });
});

describe('storyboard review', () => {
  const project: AgentUiAction = {
    app: 'storyboard',
    ctas: [],
    id: 'studio-project-storyboard-r1',
    openHref: '/storyboard/r1',
    projectId: 'r1',
    projectState: 'draft',
    title: 'Harbour run',
    type: 'studio_project_card',
  };
  const run = {
    format: '9:16',
    runId: 'r1',
    shots: [
      {
        action: 'Cast off.',
        durationSeconds: 5,
        id: 'a',
        ordinal: 1,
        stillAssetId: 'still-a',
        stillState: 'fresh',
      },
      { action: 'Open water.', durationSeconds: 7, id: 'b', ordinal: 2 },
    ],
  };
  const button = (name: string) =>
    [...document.querySelectorAll('button')].find(
      (item) =>
        item.textContent === name || item.getAttribute('aria-label') === name,
    );
  const press = (key: string) =>
    document
      .querySelector('section[aria-label^="Frame"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));

  async function show() {
    message('ui/notifications/tool-result', {
      structuredContent: {
        genfeedCards: buildCardView('storyboard_video', run, [project]),
      },
    });
    await vi.advanceTimersByTimeAsync(0);
  }

  it('lists frames in order, opens one and returns to it', async () => {
    await show();
    expect(document.body.textContent).toContain('12s · 2 frames');
    expect(document.body.textContent).toContain('No frame yet');

    button('Frame 1, 00–05s, Cast off')?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.textContent).toContain('1 / 2 · 00–05s');
    press('ArrowRight');
    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.textContent).toContain('2 / 2 · 05–12s');
    expect(document.body.textContent).toContain('Open water.');
    press('ArrowLeft');
    await vi.advanceTimersByTimeAsync(0);
    button('Next')?.click();
    await vi.advanceTimersByTimeAsync(0);
    button('All frames')?.click();
    await vi.advanceTimersByTimeAsync(0);

    const tile = button('Frame 2, 05–12s, Open water');
    expect(tile?.getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(tile);
  });

  it('only reads the frame assets and shows their pictures', async () => {
    await show();
    const [read] = hostCalls('tools/call');
    reply(read?.id, {
      structuredContent: {
        genfeedCards: buildCardView('get_job_status', {
          category: 'IMAGE',
          id: 'still-a',
          status: 'COMPLETED',
          url: 'https://cdn.genfeed.ai/still-a.png',
        }),
      },
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(
      document
        .querySelector('img[alt="Frame 1: Cast off"]')
        ?.getAttribute('src'),
    ).toBe('https://cdn.genfeed.ai/still-a.png');
    expect(hostCalls('tools/call').map((call) => call.params)).toEqual([
      {
        name: 'check_job',
        arguments: { action: 'job', input: { jobId: 'still-a' } },
      },
    ]);
  });
});
