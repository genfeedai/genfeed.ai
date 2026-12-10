import { EVENT_READY_EMAIL_COPY } from '@api/events/event-email.copy';
import { buildEventReadyEmailHtml } from '@api/events/event-ready-email.template';
import { describe, expect, it } from 'vitest';

const photo = (n: number) => ({
  alt: `Look ${n}`,
  url: `https://signed.test/photo-${n}.jpg`,
});
const URL = 'https://genfeed.ai/christmas/photos/tok';

function render(count: number, locale: 'en' | 'fr' = 'en') {
  return buildEventReadyEmailHtml({
    copy: EVENT_READY_EMAIL_COPY[locale],
    photos: Array.from({ length: count }, (_, i) => photo(i + 1)),
    url: URL,
  });
}

const images = (html: string) => html.match(/<img [^>]*alt="Look/g) ?? [];

describe('event ready email', () => {
  it.each([1, 2, 3])(
    'shows %i photo(s) inline, each linking to the private page',
    (count) => {
      const html = render(count);
      expect(images(html)).toHaveLength(count);
      expect(html.match(new RegExp(`href="${URL}"`, 'g'))?.length).toBe(
        count + 1,
      );
    },
  );

  it('shows at most three photos', () => {
    expect(images(render(5))).toHaveLength(3);
  });

  it('still has the button when no photo link could be made', () => {
    const html = render(0);
    expect(images(html)).toHaveLength(0);
    expect(html).toContain(EVENT_READY_EMAIL_COPY.en.action);
  });

  it('speaks the language of the page and stays festive', () => {
    const html = render(2, 'fr');
    expect(html).toContain('Joyeux Noël');
    expect(html).toContain('Vos photos de Noël sont prêtes');
  });

  it('refuses a link that is not http(s)', () => {
    const html = buildEventReadyEmailHtml({
      copy: EVENT_READY_EMAIL_COPY.en,
      photos: [],
      url: 'javascript:alert(1)',
    });
    expect(html).not.toContain('javascript:');
  });
});
