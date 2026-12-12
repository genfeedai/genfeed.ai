import { EventFilmEmailService } from '@api/events/event-film-email.service';
import type { EventOrder } from '@genfeedai/prisma';
import { describe, expect, it } from 'vitest';

type Message = { html: string; subject: string; text: string };

function setup(locale = 'en') {
  const messages: Message[] = [];
  const service = new EventFilmEmailService(
    {
      filmUrl: (id: string) => `https://genfeed.ai/christmas/film/${id}`,
    } as never,
    {
      deliverEmail: async (message: Message) => messages.push(message),
    } as never,
  );
  const order = { email: 'a@example.com', id: 'order-1', locale } as EventOrder;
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

  it.each(['preview', 'review', 'failed'] as const)(
    'keeps the guarantee out of the %s email',
    async (phase) => {
      const { messages, order, service } = setup();
      await service.send(order, phase);
      expect(messages[0].text).not.toContain('support@genfeed.ai');
    },
  );
});
