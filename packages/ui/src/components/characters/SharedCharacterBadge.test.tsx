import { PersonaAvailabilityMode } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import SharedCharacterBadge from '@ui/characters/SharedCharacterBadge';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations:
    () =>
    (key: string, values: { brand?: string; count?: number } = {}) =>
      [key, values.brand, values.count].filter(Boolean).join(':'),
}));

const { ALL_BRANDS, SELECTED_BRANDS } = PersonaAvailabilityMode;

describe('SharedCharacterBadge', () => {
  it.each([
    [SELECTED_BRANDS, 'Podcast', 'sharedBadge:Podcast:3'],
    [SELECTED_BRANDS, null, 'sharedBadgeUnnamed:3'],
    [ALL_BRANDS, 'Podcast', 'sharedBadgeAllBrands:Podcast'],
    [ALL_BRANDS, null, 'sharedBadgeAllBrandsUnnamed'],
  ])('with %s owned by %s reads %s', (availabilityMode, brand, text) => {
    render(
      <SharedCharacterBadge
        character={{
          availabilityMode,
          availableBrandCount: 3,
          owningBrandName: brand,
        }}
      />,
    );

    expect(screen.getByText(text)).toBeTruthy();
  });
});
