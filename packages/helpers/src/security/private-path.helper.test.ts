import { EVENT_SLUGS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import { hasPrivatePath } from './private-path.helper';

describe('hasPrivatePath', () => {
  it.each([
    ['/christmas/film/order', true],
    ['/locales/fr/christmas/photos/order', true],
    ['/de/christmas/thanks?session_id=private', true],
    ['https%3A%2F%2Fgenfeed.ai%2Fes%2Fchristmas%2Ffilm%2Forder', true],
    ['/valentines-day/film/order', true],
    ['/fr/valentines-day/film/order', true],
    ['https%3A%2F%2Fgenfeed.ai%2Fde%2Fvalentines-day%2Ffilm%2Forder', true],
    ['/gift-pages/en/valentines-day/film/order', true],
    ['/gifts', true],
    ['/wedding/film/order', true],
    ['/fr/thanksgiving-ca/thanks?session_id=private', true],
    ['/wedding', false],
    ['/wedding/partner', false],
    ['/pricing', false],
    ['/valentines-day', false],
    ['/de/valentines-day/partner', false],
    ['/valentines-day/start?recipient=partner', false],
    ['/christmas', false],
    ['/es/christmas/parents', false],
    ['/christmas/filmmakers', false],
    ['/@acme/invite/abc123', true],
    ['https://genfeed.ai/@acme/invite/abc123?x=1', true],
    ['https%3A%2F%2Fgenfeed.ai%2F%40acme%2Finvite%2Fabc123', true],
    ['/creator-profile/acme/invite/abc123', true],
    ['/u/acme/invite/abc123', true],
    ['https%3A%2F%2Fgenfeed.ai%2Fu%2Facme%2Finvite%2Fabc123', true],
    ['https://api.genfeed.ai/v1/public/previews/abc123', true],
    ['/v1/public/previews/abc123/claim', true],
    ['https%3A%2F%2Fapi.genfeed.ai%2Fv1%2Fpublic%2Fpreviews%2Fabc123', true],
    ['/@acme', false],
    ['/@acme/articles/invite-your-team', false],
    ['/@acme/articles/invite', false],
    ['/articles/how-to-invite', false],
    ['/@acme/articles/launch/preview', true],
    ['/creator-profile/acme/articles/launch/preview?previewToken=x', true],
    ['https%3A%2F%2Fgenfeed.ai%2F%40acme%2Farticles%2Flaunch%2Fpreview', true],
    ['/@acme/articles/preview', false],
    ['/articles/preview', false],
    ['/@acme/articles/launch/previews', false],
  ])('%s → %s', (value, expected) => {
    expect(hasPrivatePath(value)).toBe(expected);
  });

  it.each(EVENT_SLUGS)('covers the order pages of %s', (slug) => {
    for (const page of ['film/order', 'photos/order', 'thanks']) {
      expect(hasPrivatePath(`/${slug}/${page}`)).toBe(true);
      expect(hasPrivatePath(`/fr/${slug}/${page}`)).toBe(true);
    }
    expect(hasPrivatePath(`/${slug}`)).toBe(false);
  });
});
