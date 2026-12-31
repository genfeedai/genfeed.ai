// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { IngredientCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import adMultiplier from '../../../messages/en/pages/adMultiplier.json';
import AdMultiplierPicker from './AdMultiplierPicker';

vi.unmock('next-intl');
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));
vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientsById: () => new Map(),
}));
vi.mock('@/features/library-remix/LibraryPickerOverlay', () => ({
  default: () => null,
}));
vi.mock('@/features/ad-multiplier/hooks/use-ad-multiplier-options', () => ({
  useAdMultiplierAccounts: () => ({
    accounts: { hasElevenLabs: true, hasHeyGen: true },
    isLoading: false,
  }),
  useAdMultiplierVoices: () => ({
    hasError: false,
    isLoading: false,
    voices: [],
  }),
}));
const quote = vi.hoisted(() => ({ isAsked: false }));
vi.mock('@/features/ad-multiplier/hooks/use-ad-multiplier-quote', () => ({
  useAdMultiplierQuote: (
    _brandId: string,
    _selection: unknown,
    isEnabled: boolean,
  ) => {
    quote.isAsked = isEnabled;
    return { error: null, isLoading: false };
  },
}));

function renderPicker(metadata: {
  duration: number;
  height: number;
  width: number;
}) {
  const video = {
    category: IngredientCategory.VIDEO,
    id: 'video-1',
    metadata: { ...metadata, model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4 },
  } as IIngredient;
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ pages: { adMultiplier } }}
      onError={() => undefined}
    >
      <AdMultiplierPicker
        brandId="brand-1"
        onStarted={vi.fn()}
        people={[{ imageId: 'maya', name: 'Maya' }]}
        video={video}
      />
    </NextIntlClientProvider>,
  );
}

describe('AdMultiplierPicker', () => {
  it('states the limits before anything is picked', () => {
    renderPicker({ duration: 15, height: 1280, width: 720 });

    expect(
      screen.getByText(
        'Avatars and changes need a video of 3 to 30 seconds, at least 700 pixels on each side.',
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Maya' }));
    expect(quote.isAsked).toBe(true);
  });

  it('says why a long video is refused, and prices only its languages', () => {
    renderPicker({ duration: 45, height: 1280, width: 720 });
    const reason =
      'This video is 45 seconds long. Avatars and changes need 3 to 30 seconds. Trim it or pick another video.';

    expect(screen.getByText(reason)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Maya' }));
    expect(screen.getAllByText(reason)).toHaveLength(2);
    expect(quote.isAsked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Maya' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Spanish' }));
    expect(quote.isAsked).toBe(true);
  });

  it.each([
    [
      'barely too long',
      { duration: 30.04, height: 1280, width: 720 },
      'This video is 30.04 seconds long. Avatars and changes need 3 to 30 seconds. Trim it or pick another video.',
    ],
    [
      'too short',
      { duration: 2, height: 1280, width: 720 },
      'This video is 2 seconds long. Avatars and changes need 3 to 30 seconds. Pick a longer video.',
    ],
    [
      'too small',
      { duration: 15, height: 854, width: 480 },
      'This video is 480 × 854 pixels. Avatars and changes need at least 700 pixels on each side. Pick a larger video.',
    ],
    [
      'too large',
      { duration: 15, height: 4320, width: 7680 },
      'This video is 7680 × 4320 pixels. Avatars and changes need at most 4553 pixels on each side. Scale it down or pick another video.',
    ],
  ])('says why a video that is %s is refused', (_name, metadata, reason) => {
    renderPicker(metadata);

    expect(screen.getByText(reason)).toBeInTheDocument();
  });
});
