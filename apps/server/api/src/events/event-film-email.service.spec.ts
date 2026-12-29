import { EventFilmEmailService } from '@api/events/event-film-email.service';
import type { FilmOrder } from '@api/events/event-film-media.service';
import { fakeProcessImage } from '@api/services/files-microservice/client/image-process.fixture';
import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import type { IEmailDeliveryRequest } from '@genfeedai/contracts/interfaces';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

type Message = IEmailDeliveryRequest & { text: string };
vi.mock('@libs/security/bounded-download', () => ({
  downloadBounded: async (url: string) => {
    const background = url.endsWith('/print')
      ? 'red'
      : url.endsWith('/cover')
        ? 'blue'
        : 'lime';
    return {
      data: await sharp({
        create: { width: 90, height: 160, channels: 3, background },
      })
        .png()
        .toBuffer(),
    };
  },
}));

async function pixels(mail: Message) {
  const bytes = Buffer.from(mail.attachments?.[0].content ?? '', 'base64');
  const image = sharp(bytes);
  expect(await image.metadata()).toMatchObject({
    format: 'jpeg',
    width: 468,
    height: 832,
  });
  const data = await image.removeAlpha().raw().toBuffer();
  return (x: number, y: number) => [
    ...data.subarray((y * 468 + x) * 3, (y * 468 + x) * 3 + 3),
  ];
}

function setup(locale = 'en', slug = 'christmas', artwork = false) {
  const messages: Message[] = [];
  const files = {
    getPresignedDownloadUrlForObjectKey: async (key: string) =>
      `https://private.test/${key}`,
    processImage: vi.fn(fakeProcessImage),
  };
  const service = new EventFilmEmailService(
    {
      filmUrl: (slug: string, id: string) =>
        `https://genfeed.ai/${slug}/film/${id}`,
    } as never,
    {
      deliverEmail: async (message: Message) => messages.push(message),
    } as never,
    files as never,
  );
  const order = {
    email: 'a@example.com',
    id: 'order-1',
    locale,
    slug,
    film: {
      names: ['Mia'],
      filmType: 'kids',
      items: (artwork ? ['cover', 'poster', 'print'] : []).map((kind) => ({
        kind,
        storageKey: kind,
      })),
    },
  } as unknown as FilmOrder;
  return { files, messages, order, service };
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

describe('Premiere film delivery', () => {
  const illustrated = () => setup('en', 'christmas', true);
  it('links the clean inline poster and the watch action to the same private page', async () => {
    const { messages, order, service } = illustrated();
    await service.send(order, 'ready');
    const mail = messages[0];
    expect(mail.html).toContain('Mia’s film is ready');
    expect(mail.html).toContain('Watch your film');
    expect(mail.html).toContain('src="cid:film-poster"');
    expect(
      mail.html.match(/href="https:\/\/genfeed.ai\/christmas\/film\/order-1"/g),
    ).toHaveLength(2);
    expect(mail.attachments).toEqual([
      {
        content: expect.any(String),
        contentId: 'film-poster',
        contentType: 'image/jpeg',
        filename: 'poster.jpg',
      },
    ]);
    const pixel = await pixels(mail);
    expect(pixel(20, 20)[0]).toBeGreaterThan(240);
    // White play disc and dark triangle are embedded in the attached image.
    expect(Math.min(...pixel(200, 490))).toBeGreaterThan(215);
    expect(Math.max(...pixel(234, 490))).toBeLessThan(80);
    expect(JSON.stringify(mail)).not.toContain('private.test');
    expect(mail.text).toContain('This link is private');
  });
  it('renders the cover with a clean title when no print exists', async () => {
    const { messages, order, service } = illustrated();
    order.film.items = order.film.items.filter((i) => i.kind !== 'print');
    await service.send(order, 'ready');
    const pixel = await pixels(messages[0]);
    expect(pixel(20, 20)[2]).toBeGreaterThan(240);
    expect(pixel(20, 820)[2]).toBeLessThan(100);
  });
  it('never sends the watermarked preview as the finished film', async () => {
    const { messages, order, service } = illustrated();
    order.film.items = order.film.items.filter((i) => i.kind === 'poster');
    await service.send(order, 'ready');
    expect(messages[0].attachments).toBeUndefined();
    expect(messages[0].html).not.toContain('cid:');
  });
  it('keeps the page usable if image processing fails or exceeds the JSON budget', async () => {
    const { messages, order, service, files } = illustrated();
    files.processImage.mockRejectedValueOnce(new Error('unavailable'));
    await service.send(order, 'preview');
    files.processImage.mockImplementationOnce(async (input, request) => {
      const image = await fakeProcessImage(input, request);
      return {
        ...image,
        outputs: image.outputs.map((output) => ({
          ...output,
          data: Buffer.alloc(76000),
        })),
      };
    });
    await service.send(order, 'ready');
    for (const message of messages) {
      expect(Buffer.byteLength(JSON.stringify(message))).toBeLessThan(
        100 * 1024,
      );
      expect(message.attachments).toBeUndefined();
      expect(message.html).not.toContain('cid:');
      expect(message.html).toContain('/film/order-1');
    }
  });
  it.each(['preview', 'review', 'deadline', 'reminder', 'failed'] as const)(
    'uses the right artwork and controls for %s',
    async (phase) => {
      const { messages, order, service } = illustrated();
      await service.send(order, phase);
      const mail = messages[0];
      if (phase === 'failed') expect(mail.attachments).toBeUndefined();
      else expect((await pixels(mail))(234, 490)[1]).toBeGreaterThan(240);
      for (const part of [mail.html, mail.text]) {
        expect(part.includes('#unsubscribe')).toBe(
          ['preview', 'deadline', 'reminder'].includes(phase),
        );
        if (phase === 'review') expect(part).toContain('12 hours');
        if (phase === 'deadline')
          expect(part).toContain('24 December, 10:00 CET');
      }
    },
  );
  it.each(['en', 'fr', 'de', 'es'])(
    'renders every occasion with escaped names and a localized action in %s',
    async (locale) => {
      for (const slug of Object.keys(EVENT_PAGES)) {
        const { messages, order, service } = setup(locale, slug);
        order.film.names = ['<Mia>'];
        await service.send(order, 'ready');
        const { html, text } = messages[0];
        expect(html).toContain('&lt;Mia&gt;');
        expect(html).not.toContain('<Mia>');
        expect(html).toContain(`lang="${locale}"`);
        expect(text).toContain('<Mia>');
        expect(html.includes('Watch your film')).toBe(locale === 'en');
        expect(Buffer.byteLength(html)).toBeLessThan(102 * 1024);
      }
    },
  );
});
