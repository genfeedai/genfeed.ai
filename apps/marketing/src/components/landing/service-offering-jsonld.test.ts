import { buildDoneWithYouJsonLd } from '@web-components/landing/service-offering-jsonld';
import { describe, expect, it } from 'vitest';

describe('buildDoneWithYouJsonLd', () => {
  it('describes the offer as a sentence, not the price-note fragment', () => {
    const { offers } = buildDoneWithYouJsonLd();

    expect(offers.description).toMatch(/^[A-Z]/u);
    expect(offers.description).toContain('3-month minimum');
    expect(offers.description).toContain('billed on top');
  });
});
