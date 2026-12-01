import { describe, expect, it } from 'vitest';
import {
  buildOutlierCard,
  closeOutlierCard,
  createOutlierBadge,
} from '~platforms/outlier/outlier-badge';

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
