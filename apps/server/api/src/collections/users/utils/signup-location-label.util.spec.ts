import { describe, expect, it } from 'vitest';
import { formatSignupLocation } from './signup-location-label.util';

describe('formatSignupLocation', () => {
  it('joins city, region and country without repeating a name', () => {
    expect(
      formatSignupLocation({
        city: 'Lisbon',
        country: 'Portugal',
        region: 'Lisbon',
      }),
    ).toBe('Lisbon, Portugal');
    expect(
      formatSignupLocation({
        city: 'Austin',
        country: 'United States',
        region: 'Texas',
      }),
    ).toBe('Austin, Texas, United States');
  });

  it('keeps just the country when the database has nothing finer', () => {
    expect(
      formatSignupLocation({ city: null, country: 'France', region: null }),
    ).toBe('France');
  });

  it('is null when nothing is known', () => {
    expect(formatSignupLocation(null)).toBeNull();
    expect(
      formatSignupLocation({ city: null, country: null, region: null }),
    ).toBeNull();
  });
});
