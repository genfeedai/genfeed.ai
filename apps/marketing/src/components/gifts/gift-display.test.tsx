import { orderByDate, upcomingDates } from '@data/gift-calendar';
import { parseGiftManifest } from '@data/gift-manifest';
import { giftPages } from '@data/gift-pages';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GiftDisplay } from './gift-display';
import { giftLabels } from './gift-labels';

const now = Date.parse('2027-01-10T12:00:00Z');
const image = '/assets/sample/still.jpg';
const video = '/assets/sample/clip.mp4';
const minimal = {
  title: 'Sample title',
  description: 'Sample description',
  example: 'Sample letter',
  recipients: { partner: { title: 'Sample partner', prompt: 'A question' } },
};
const filled = {
  ...minimal,
  deadlineLabel: 'Sample deadline',
  hero: {
    image,
    video,
    caption: 'Hero caption',
    highlights: ['Hero highlight'],
  },
  gallery: {
    title: 'Gallery title',
    items: [1, 2, 3].map((n) => ({
      image: `/assets/sample/${n}.jpg`,
      alt: `Still ${n}`,
    })),
  },
  clips: { title: 'Clips title', items: [{ video, poster: image }] },
  cast: {
    title: 'Cast title',
    photoLabel: 'Photo',
    characterLabel: 'Character',
    items: [{ name: 'Cast name', photo: image, character: image }],
  },
  steps: {
    title: 'Steps title',
    items: [
      { title: 'First', description: 'One' },
      { title: 'Second', description: 'Two' },
    ],
  },
  recipientsHeading: { title: 'Recipients title' },
  tiers: {
    title: 'Tiers title',
    items: [{ name: 'Sample tier', price: '€11', features: ['A feature'] }],
  },
  addOns: {
    title: 'Add-ons title',
    items: [{ name: 'Sample extra', price: '€22' }],
  },
  photoPack: {
    title: 'Photo pack title',
    description: 'Photo pack text',
    images: [image],
  },
  faq: {
    title: 'FAQ title',
    items: [{ question: 'Sample question?', answer: 'Sample answer' }],
  },
  guarantee: { title: 'Guarantee title', description: 'Guarantee text' },
};
const FREE_TITLES = [
  'Hero caption',
  'Hero highlight',
  'Gallery title',
  'Clips title',
  'Cast title',
  'Steps title',
  'Recipients title',
  'FAQ title',
  'Guarantee title',
];
const PRICED_TITLES = ['Tiers title', 'Add-ons title', 'Photo pack title'];

const occasion = (
  slug: string,
  dates: string[] = [],
  en: object = minimal,
  more: object = {},
) => ({ slug, dates, locales: { en, ...more } });
const manifest = (occasions: object[], more: object = {}) =>
  parseGiftManifest(JSON.stringify({ version: 1, occasions, ...more }));

function render(
  path: string,
  occasions: object[],
  { at = now }: { at?: number } = {},
) {
  const page = giftPages(manifest(occasions)).get(path);
  if (!page) throw new Error(`No page at ${path}`);
  return renderToStaticMarkup(<GiftDisplay now={at} page={page} />);
}
/** Destinations of the cards on a page, in reading order. */
const cards = (html: string) =>
  [
    ...html
      .slice(html.indexOf('<main'))
      .matchAll(/<li[^>]*><a[^>]* href="([^"#]+)"/g),
  ].map(([, path]) => path);

describe('event page', () => {
  it('shows only the parts an event has content for', () => {
    const html = render('/valentines-day', [
      occasion('valentines-day', ['2027-02-14']),
    ]);
    for (const text of [
      minimal.title,
      minimal.description,
      minimal.example,
      minimal.recipients.partner.title,
      'dateTime="2027-02-14"',
    ])
      expect(html).toContain(text);
    for (const text of [...FREE_TITLES, ...PRICED_TITLES])
      expect(html).not.toContain(text);
    expect(html).not.toMatch(/<video|role="timer"/);
    // An illustration stands in for the missing hero picture.
    expect(html).toContain('data:image/svg+xml');
  });

  it('adds each part with its content, in the order of a sales page', () => {
    const html = render('/wedding', [occasion('wedding', [], filled)]);
    const positions = FREE_TITLES.slice(2).map((text) => html.indexOf(text));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    for (const text of FREE_TITLES) expect(html).toContain(text);
    expect(html).toContain(`https://cdn.genfeed.ai${video}`);
  });

  it('uses checkout prices even if the published three-tier copy is stale', () => {
    const tiers = {
      ...filled.tiers,
      items: ['Classic', 'Extended', 'Keepsake'].map((name) => ({
        ...filled.tiers.items[0],
        name,
        price: '$54.99',
      })),
    };
    const html = render('/valentines-day', [
      occasion('valentines-day', [], { ...filled, tiers }),
    ]);
    expect(html).not.toContain('$54.99');
    for (const price of ['$39.99', '$49.99', '$59.99'])
      expect(html).toContain(price);
  });

  it('keeps prices off the page in a language that cannot order', () => {
    const occasions = [occasion('valentines-day', [], filled, { he: filled })];
    const html = render('/he/valentines-day', occasions);
    for (const text of PRICED_TITLES) expect(html).not.toContain(text);
    expect(html).not.toMatch(
      /[€$£]|checkout|coming soon|\/start|<button[^>]* disabled=""/i,
    );
    const ordered = render('/valentines-day', occasions);
    for (const text of [...PRICED_TITLES, '€11', '€22'])
      expect(ordered).toContain(text);
    expect(ordered).toContain('$39.99');
    expect(ordered).toContain('href="/valentines-day/start"');
  });

  it('keeps the way to the film on screen on phones, for the same person', () => {
    const occasions = [occasion('valentines-day', [], filled, { he: filled })];
    const bar = (path: string) =>
      render(path, occasions).split('data-film-navigation="true"')[1];
    expect(bar('/valentines-day')).toContain('href="/valentines-day/start"');
    expect(bar('/valentines-day/partner')).toContain(
      'href="/valentines-day/start?recipient=partner"',
    );
    expect(bar('/he/valentines-day')).toBeUndefined();
  });

  it('sells the film on the page of a recipient too', () => {
    const recipients = {
      partner: { title: 'Sample partner', prompt: 'A question', image },
      friends: { title: 'Sample friends', prompt: 'Another question' },
    };
    const html = render('/valentines-day/partner', [
      {
        ...occasion('valentines-day', ['2027-02-14'], {
          ...filled,
          recipients,
        }),
        deadline: '2027-02-12T10:00:00+01:00',
      },
    ]);
    for (const text of [
      'Sample partner',
      'A question',
      'Hero highlight',
      ...FREE_TITLES.slice(2),
      ...PRICED_TITLES,
      '$39.99',
      'role="timer"',
    ])
      expect(html).toContain(text);
    expect(html).not.toContain('href="/valentines-day/start"');
    expect(html).toContain('href="/valentines-day/start?recipient=partner"');
    expect(html).toContain('href="/valentines-day/friends"');
    // The visitor has already chosen who the film is for.
    expect(html).not.toContain('href="#recipients"');
  });

  it('opens a recipient page on its own picture, not on the film of the occasion', () => {
    const hero = (recipient: object) => {
      const partner = { title: 'P', prompt: 'Q', ...recipient };
      const copy = { ...filled, clips: undefined, recipients: { partner } };
      return render('/valentines-day/partner', [
        occasion('valentines-day', [], copy),
      ]);
    };
    for (const key of ['image', 'ogImage']) {
      const html = hero({ [key]: '/assets/sample/partner.jpg' });
      expect(html).toContain('partner.jpg');
      expect(html).not.toContain(video);
    }
    expect(hero({})).toContain(video);
  });

  it('keeps selling after the date and the deadline have passed', () => {
    const past = {
      ...occasion('valentines-day', ['2027-02-14'], filled),
      deadline: '2027-02-12T10:00:00+01:00',
    };
    const html = render('/valentines-day', [past], {
      at: Date.parse('2027-12-20T12:00:00Z'),
    });
    expect(html).toContain('href="/valentines-day/start"');
    expect(html).toContain('$39.99');
  });

  it('sets the accent of a headline apart without changing its words', () => {
    const html = render('/valentines-day', [
      occasion('valentines-day', [], {
        ...filled,
        hero: {
          ...filled.hero,
          title: 'Your story, made into a film',
          titleAccent: 'made into a film',
        },
      }),
    ]);
    const heading = html.match(/<h1[^>]*>(.*?)<\/h1>/s)?.[1] ?? '';
    expect(heading).toMatch(/<[^>]+>made into a film</);
    expect(heading.replace(/<[^>]+>/g, '')).toBe(
      'Your story, made into a film',
    );
  });

  it('never leaves one person alone on the last row', () => {
    const everyone = [
      'parents',
      'grandparents',
      'kids',
      'partner',
      'siblings',
      'family',
      'abroad',
    ];
    const html = render('/eid-al-fitr', [
      occasion('eid-al-fitr', [], {
        ...minimal,
        recipients: Object.fromEntries(
          everyone.map((id) => [id, { title: id, prompt: 'A question' }]),
        ),
      }),
    ]);
    const people = html.slice(html.indexOf('id="recipients"'));
    const widths = people.match(/<li class="[^"]*lg:w-\[calc\(25%/g) ?? [];
    // Four to a row: seven people make a row of four and a row of three.
    expect(widths).toHaveLength(everyone.length);
  });

  it('shows the picture an example became', () => {
    const html = render('/valentines-day', [
      occasion('valentines-day', [], {
        ...filled,
        exampleImage: '/assets/sample/letter.jpg',
      }),
    ]);
    expect(html).toContain(encodeURIComponent('/assets/sample/letter.jpg'));
  });

  it('keeps every link, the logo included, within the occasion', () => {
    const html = render('/wedding', [occasion('wedding', [], filled)]);
    const targets = [...html.matchAll(/href="([^"]+)"/g)].map(([, to]) => to);
    expect(new Set(targets)).toEqual(
      new Set([
        '/wedding',
        '/wedding/partner',
        '/wedding/start',
        '#recipients',
      ]),
    );
  });
});

describe('deadline', () => {
  const deadline = '2027-02-12T10:00:00+01:00';
  const dated = {
    ...occasion('valentines-day', ['2027-02-14'], filled),
    deadline,
  };
  it('counts down on a dated event until the deadline has passed', () => {
    expect(render('/valentines-day', [dated])).toContain('role="timer"');
    expect(
      render('/valentines-day', [dated], { at: Date.parse(deadline) }),
    ).not.toContain('role="timer"');
  });
  it('never shows on an undated event or a pet memorial', () => {
    for (const event of [
      { ...dated, slug: 'birthday', dates: [] },
      { ...dated, slug: 'pet-memorial' },
    ]) {
      const html = render(`/${event.slug}`, [event]);
      expect(html).toContain(minimal.title);
      expect(html).not.toMatch(/role="timer"|Sample deadline|<time/);
    }
  });
});

describe('gifts home page', () => {
  const events = [
    occasion('birthday'),
    occasion('thanksgiving', ['2026-11-26']),
    occasion('mothers-day', ['2027-05-09', '2027-03-14']),
    occasion('pet-memorial', ['2027-01-20']),
    occasion('valentines-day', ['2027-02-14']),
  ];
  it('lists the next events first, then undated ones, then past ones', () => {
    const html = render('/gifts', events);
    expect(cards(html)).toEqual([
      '/valentines-day',
      '/mothers-day',
      '/birthday',
      '/pet-memorial',
      '/thanksgiving',
    ]);
    expect(html).toContain(giftLabels.en.comingUp);
    expect(html).toContain(giftLabels.en.moreOccasions);
    expect(html).not.toContain('2026-11-26');
    expect(html).not.toContain('2027-01-20');
  });
  it('works with a single event and sells nothing', () => {
    const html = render('/gifts', [occasion('valentines-day', [], filled)]);
    expect(cards(html)).toEqual(['/valentines-day']);
    expect(html).toContain(giftLabels.en.homeTitle);
    expect(html).not.toMatch(/[€$£]/);
  });
  it('takes its introduction from the content when there is one', () => {
    const page = giftPages(
      manifest([occasion('wedding')], {
        home: { en: { title: 'Own title', description: 'Own intro' } },
      }),
    ).get('/gifts');
    if (!page) throw new Error('No home page');
    const html = renderToStaticMarkup(<GiftDisplay now={now} page={page} />);
    expect(html).toContain('Own title');
    expect(html).not.toContain(giftLabels.en.homeTitle);
  });
});

describe('languages', () => {
  const occasions = [
    occasion('wedding', [], minimal, { he: filled, fr: minimal }),
  ];
  it.each(['/he/gifts', '/he/wedding', '/he/wedding/partner'])(
    'lays %s out from right to left',
    (path) =>
      expect(render(path, occasions)).toMatch(/<div[^>]* dir="rtl" lang="he"/),
  );
  it('links every translation and no other language', () => {
    const html = render('/wedding', occasions);
    expect(html).toMatch(/<div[^>]* dir="ltr" lang="en"/);
    expect(cards(html)).toEqual(
      expect.arrayContaining(['/wedding', '/fr/wedding', '/he/wedding']),
    );
    expect(html).not.toContain('/de/wedding');
  });
});

describe('optional content', () => {
  it.each([
    ['markup', { faq: { title: '<b>x</b>', items: filled.faq.items } }],
    ['an unknown field', { steps: { ...filled.steps, cta: 'x' } }],
    [
      'a single still',
      { gallery: { title: 'x', items: [{ image, alt: '' }] } },
    ],
    [
      'a foreign image',
      { hero: { image: 'https://example.org/assets/a.jpg' } },
    ],
    ['a video without a poster', { hero: { video } }],
    [
      'an image as a video',
      { clips: { title: 'x', items: [{ video: image, poster: image }] } },
    ],
    [
      'an email address',
      { guarantee: { title: 'x', description: 'a@example.org' } },
    ],
  ])('rejects %s without echoing it', (_, extra) => {
    expect(() =>
      manifest([occasion('wedding', [], { ...minimal, ...extra })]),
    ).toThrow(/^Invalid gift display manifest$/);
  });
});

describe('dates', () => {
  it('keeps a date until it has ended everywhere', () => {
    const end = Date.parse('2027-02-15T12:00:00Z');
    expect(upcomingDates(['2027-02-14'], end - 1)).toEqual(['2027-02-14']);
    expect(upcomingDates(['2027-02-14'], end)).toEqual([]);
  });
  it('shows the dates of one season only', () => {
    expect(
      upcomingDates(['2028-03-26', '2027-05-09', '2027-03-14'], now),
    ).toEqual(['2027-03-14', '2027-05-09']);
  });
  it('keeps the given order among events without a date', () => {
    const events = [
      { id: 1, dates: [] },
      { id: 2, dates: [] },
    ];
    expect(orderByDate(events, now).others).toEqual(events);
  });
});
