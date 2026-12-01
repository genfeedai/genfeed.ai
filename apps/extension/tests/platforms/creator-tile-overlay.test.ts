import { Platform } from '@genfeedai/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getCreatorBaselines = vi.hoisted(() => vi.fn());
vi.mock('~platforms/outlier/creator-baseline-client', () => ({
  clearCreatorBaselines: vi.fn(),
  getCreatorBaselines,
}));

import { createCreatorTileOverlay } from '~platforms/outlier/creator-tile-overlay';
import { instagramReelsAdapter } from '~platforms/outlier/instagram-reels';

// The jsdom page is on localhost, so the adapter's own host check is swapped.
const adapter = { ...instagramReelsAdapter, hostname: /localhost/ };

const BASELINE = {
  displayName: null,
  handle: 'creator',
  medianViews: 100_000,
  platform: Platform.INSTAGRAM,
  readAt: '2026-12-01T10:00:00.000Z',
  sampleSize: 20,
};

function tile(views: string): string {
  return `<div style="position: relative"><a href="/creator/reel/R${views}/"><div><svg><title>View count icon</title></svg><span>${views}</span></div></a></div>`;
}

function badges(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>('[data-genfeed-outlier-key]'),
  ];
}

function badgeTexts(): string[] {
  return badges().map((host) => host.shadowRoot?.textContent ?? '');
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(400);
}

function setSettings(settings: Record<string, unknown>): void {
  vi.mocked(chrome.storage.local.get).mockResolvedValue({
    'genfeed-settings': settings,
  });
}

describe('creator tile overlay', () => {
  let overlay: ReturnType<typeof createCreatorTileOverlay>;

  beforeEach(() => {
    overlay = createCreatorTileOverlay(adapter);
    vi.useFakeTimers();
    getCreatorBaselines.mockReset();
    getCreatorBaselines.mockResolvedValue(new Map([['creator', BASELINE]]));
    window.history.pushState({}, '', '/creator/reels/');
    document.body.innerHTML = [tile('450k'), tile('120k'), tile('40k')].join(
      '',
    );
    setSettings({ outlierMinTier: 'all', showOutlierScores: true });
  });

  afterEach(() => {
    overlay.stop();
    vi.useRealTimers();
  });

  it('badges each reel with its multiple of the creator typical reel', async () => {
    overlay.sync();
    await settle();

    expect(badgeTexts().map((text) => text.match(/\d+(\.\d)?x/)?.[0])).toEqual([
      '4.5x',
      '1.2x',
      '0.4x',
    ]);
    expect(getCreatorBaselines).toHaveBeenCalledWith('instagram', [
      'creator',
      'creator',
      'creator',
    ]);
  });

  it('shows only outliers when the minimum is 3x', async () => {
    setSettings({ outlierMinTier: 'outlier', showOutlierScores: true });

    overlay.sync();
    await settle();

    expect(badges()).toHaveLength(1);
    expect(badgeTexts()[0]).toContain('4.5x');
  });

  it('adds no badge for a creator the library has no baseline for', async () => {
    getCreatorBaselines.mockResolvedValue(new Map([['creator', null]]));

    overlay.sync();
    await settle();

    expect(badges()).toHaveLength(0);
  });

  it('adds no badge when scores are switched off', async () => {
    setSettings({ outlierMinTier: 'all', showOutlierScores: false });

    overlay.sync();
    await settle();

    expect(badges()).toHaveLength(0);
    expect(getCreatorBaselines).not.toHaveBeenCalled();
  });

  it('does nothing on a page that is not a Reels tab', async () => {
    window.history.pushState({}, '', '/creator/');

    overlay.sync();
    await settle();

    expect(badges()).toHaveLength(0);
    expect(getCreatorBaselines).not.toHaveBeenCalled();
  });
});
