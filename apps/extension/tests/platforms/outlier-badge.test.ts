import { describe, expect, it, vi } from 'vitest';
import {
  buildOutlierCard,
  closeOutlierCard,
  createOutlierBadge,
} from '~platforms/outlier/outlier-badge';
import {
  buildSourceSnapshot,
  isRawSourceCapture,
} from '~platforms/source-capture-snapshot';
import { currentToastText } from '~platforms/ui/toast';

const READY = {
  baseline: { medianViews: 100_000, sampleSize: 12 },
  ratio: 4.2,
  state: 'ready' as const,
  tier: 'outlier' as const,
};
const input = {
  ageText: '3d ago',
  creator: 'MKBHD',
  note: 'Calculated by Genfeed from the numbers on this page, not provided by YouTube.',
  noun: 'video',
  score: READY,
  views: 420_000,
};

function pill(host: HTMLElement): HTMLButtonElement {
  const button = host.shadowRoot?.querySelector('button');
  if (!button) throw new Error('no pill');
  return button;
}

describe('createOutlierBadge', () => {
  it('uses four distinct performance colors and matches the detail card', () => {
    const colors = new Set<string>();
    for (const [tier, ratio] of [
      ['below', 0.5],
      ['above', 1],
      ['outlier', 3],
      ['breakout', 10],
    ] as const) {
      const data = { ...input, score: { ...READY, ratio, tier } };
      const button = pill(createOutlierBadge(data));
      const card = buildOutlierCard(data);
      const tag = card.querySelector<HTMLElement>('[data-tier]');
      expect(
        card.querySelector<HTMLElement>('.dot')?.style.backgroundColor,
      ).toBe(button.style.backgroundColor);
      expect(button.style.backgroundColor).toBeTruthy();
      expect(tag?.style.backgroundColor).toBe(button.style.backgroundColor);
      expect(button.dataset.tier).toBe(tier);
      colors.add(button.style.backgroundColor);
    }
    expect(colors.size).toBe(4);
  });

  it('names the multiple on a button', () => {
    const button = pill(createOutlierBadge(input));

    expect(button.textContent).toBe('4.2x');
    expect(button.getAttribute('aria-label')).toBe(
      'Genfeed outlier score: 4.2x the typical video of this creator',
    );
  });

  it('shows a video under 48 hours old as New', () => {
    const button = pill(
      createOutlierBadge({
        ...input,
        score: { baseline: null, ratio: null, state: 'new', tier: null },
      }),
    );

    expect(button.textContent).toBe('New');
  });

  it('opens its card on click and closes it on Escape', () => {
    document.body.replaceChildren();
    pill(createOutlierBadge(input)).click();

    expect(document.body.textContent).toBe('');
    const cards = [...document.body.children].filter((node) =>
      node.shadowRoot?.querySelector('[role="dialog"]'),
    );
    expect(cards).toHaveLength(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.body.children).toHaveLength(0);
    closeOutlierCard();
  });
});

describe('buildOutlierCard', () => {
  it('states what the score is calculated from', () => {
    const card = buildOutlierCard(input);

    expect(card.textContent).toContain('4.2x the typical video of MKBHD');
    expect(card.textContent).toContain('420K views');
    expect(card.textContent).toContain('median of 12');
    expect(card.textContent).toContain('not provided by YouTube');
  });

  it('leaves out the age when the page shows none, and names the post kind', () => {
    const card = buildOutlierCard({
      ...input,
      ageText: null,
      creator: '@creator',
      note: "Calculated from this reel's views and the creator's typical reel, not provided by Instagram.",
      noun: 'reel',
    });

    expect(card.textContent).toContain('4.2x the typical reel of @creator');
    expect(card.textContent).toContain('This reel420K views');
    expect(card.textContent).not.toContain('Posted');
    expect(card.textContent).toContain('not provided by Instagram');
  });

  it('explains a video that is too new', () => {
    const card = buildOutlierCard({
      ...input,
      score: { baseline: null, ratio: null, state: 'new', tier: null },
    });

    expect(card.textContent).toContain('48 hours old');
  });
});

describe('outlier source actions', () => {
  const source = {
    ...input,
    platform: 'youtube' as const,
    url: 'https://www.youtube.com/watch?v=abc123',
    externalIdentity: 'abc123',
    title: 'A new idea',
    thumbnailUrl: 'https://i.ytimg.com/preview.jpg',
  };
  it('omits both actions without a link', () => {
    expect(buildOutlierCard(input).querySelector('button')).toBeNull();
  });
  it.each([
    [false, 'Saved for later'],
    [true, 'Already saved'],
  ] as const)(
    'saves only the clicked video, deduplicated %s',
    async (deduplicated, label) => {
      const send = vi.mocked(chrome.runtime.sendMessage);
      send.mockReset().mockResolvedValueOnce({
        success: true,
        data: { deduplicated },
      } as never);
      const [save] = buildOutlierCard(source).querySelectorAll('button');
      expect(save.textContent).toBe('Save as source');
      save.click();
      expect(save.disabled).toBe(true);
      save.click();
      await vi.waitFor(() => expect(save.textContent).toBe(label));
      expect(currentToastText()).toContain(label);
      expect(send).toHaveBeenCalledExactlyOnceWith({
        event: 'importedSourceSave',
        raw: expect.objectContaining({
          author: source.creator,
          title: source.title,
          url: source.url,
        }),
      });
      const message: unknown = send.mock.calls[0][0];
      const raw = (message as { raw: unknown }).raw;
      if (!isRawSourceCapture(raw)) throw new Error('Invalid capture');
      expect(buildSourceSnapshot({ raw })).toMatchObject({
        canonicalUrl: source.url,
        selectedMedia: {
          kind: 'video',
          availability: 'embed_only',
          url: source.url,
        },
      });
    },
  );
  it('allows retry and explains a failed save', async () => {
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValueOnce({
      success: false,
      error: 'Select a brand',
    } as never);
    const [save] = buildOutlierCard(source).querySelectorAll('button');
    save.click();
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    expect(currentToastText()).toBe('Select a brand');
  });
  it('closes the card and opens Remix with the clicked video', () => {
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValueOnce({
      success: true,
    } as never);
    pill(createOutlierBadge(source)).click();
    const card = document.body.lastElementChild;
    const remix = card?.shadowRoot?.querySelectorAll('button')[1];
    expect(remix?.textContent).toBe('Remix');
    remix?.click();
    expect(card?.isConnected).toBe(false);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      event: 'SHORTCUT_REMIX',
      payload: {
        author: source.creator,
        content: source.title,
        platform: source.platform,
        url: source.url,
      },
    });
  });
});
