import { getHomeFaqItems } from '@website-src/i18n/copy/home';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import HomeFaq from './_faq';

describe('the home FAQ before any script runs', () => {
  it.each(['en', 'fr'] as const)(
    'has every question and answer in the %s page HTML',
    (locale) => {
      const html = renderToString(<HomeFaq locale={locale} />);

      for (const item of getHomeFaqItems(locale)) {
        expect(html).toContain(item.question);
        expect(html).toContain(
          item.answer.replace(/&/g, '&amp;').replace(/’/g, '’'),
        );
      }
    },
  );
});
