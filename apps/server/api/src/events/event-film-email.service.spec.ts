import { EventFilmEmailService } from '@api/events/event-film-email.service';
import type { EventOrder } from '@genfeedai/prisma';
import { describe, expect, it } from 'vitest';

type Message = { html: string; subject: string; text: string };

function setup(locale = 'en', slug = 'christmas') {
  const messages: Message[] = [];
  const service = new EventFilmEmailService(
    {
      filmUrl: (slug: string, id: string) =>
        `https://genfeed.ai/${slug}/film/${id}`,
    } as never,
    {
      deliverEmail: async (message: Message) => messages.push(message),
    } as never,
  );
  const order = {
    email: 'a@example.com',
    id: 'order-1',
    locale,
    slug,
  } as EventOrder;
  return { messages, order, service };
}

describe('EventFilmEmailService', () => {
  it.each([
    ['en', 'we remake your film once, free'],
    ['de', 'einmal kostenlos neu'],
    ['fr', 'une fois, gratuitement'],
    ['es', 'una vez, gratis'],
  ])(
    'offers the remake-then-refund guarantee in the %s ready email',
    async (locale, phrase) => {
      const { messages, order, service } = setup(locale);
      await service.send(order, 'ready');
      expect(messages[0].text).toContain(phrase);
      expect(messages[0].text).toContain('support@genfeed.ai');
      expect(messages[0].html).toContain(phrase);
    },
  );

  it.each([
    ['en', /48 hours, or by 27 December/, /14 days/],
    ['de', /48 Stunden .*27\. Dezember/, /14 Tagen/],
    ['fr', /48 heures, ou jusqu’au 27 décembre/, /14 jours/],
    ['es', /48 horas, o hasta el 27 de diciembre/, /14 días/],
  ])(
    'gives Christmas buyers 48 hours or until 27 December, and others 14 days (%s)',
    async (locale, christmas, others) => {
      for (const [slug, own, foreign] of [
        ['christmas', christmas, others],
        ['birthday', others, christmas],
        ['valentines-day', others, christmas],
      ] as const) {
        const { messages, order, service } = setup(locale, slug);
        await service.send(order, 'ready');
        expect(messages[0].text).toMatch(own);
        expect(messages[0].text).not.toMatch(foreign);
      }
    },
  );

  it.each(['preview', 'review', 'failed'] as const)(
    'keeps the guarantee out of the %s email',
    async (phase) => {
      const { messages, order, service } = setup();
      await service.send(order, phase);
      expect(messages[0].text).not.toContain('support@genfeed.ai');
    },
  );

  it.each(['en', 'de', 'fr', 'es'])(
    'names no other event and no deadline in an occasion film email (%s)',
    async (locale) => {
      const { messages, order, service } = setup(locale, 'birthday');
      for (const phase of [
        'preview',
        'review',
        'ready',
        'reminder',
        'failed',
      ] as const) {
        await service.send(order, phase);
      }
      expect(messages).toHaveLength(5);
      for (const { html, subject, text } of messages) {
        expect(`${subject} ${text} ${html}`).not.toMatch(
          /christmas|weihnacht|noël|navidad|valentin/i,
        );
        expect(text).toContain('https://genfeed.ai/birthday/film/order-1');
      }
    },
  );

  it.each(['en', 'de', 'fr', 'es'])(
    "never mentions Christmas in a Valentine's film email (%s)",
    async (locale) => {
      const { messages, order, service } = setup(locale, 'valentines-day');
      for (const phase of [
        'preview',
        'review',
        'ready',
        'reminder',
        'deadline',
        'failed',
      ] as const) {
        await service.send(order, phase);
      }
      expect(messages).toHaveLength(6);
      for (const { html, subject, text } of messages) {
        expect(`${subject} ${text} ${html}`).not.toMatch(
          /christmas|weihnacht|noël|navidad/i,
        );
        // Christmas's order date. The markup has its own 24s (line heights).
        expect(`${subject} ${text}`).not.toContain('24');
        expect(text).toContain(
          'https://genfeed.ai/valentines-day/film/order-1',
        );
      }
    },
  );
});
