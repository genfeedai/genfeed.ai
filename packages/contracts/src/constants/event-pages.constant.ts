/**
 * Event landing pages (genfeed.ai/<slug>): one page per season, one photo in,
 * a set of looks out, paid once with no account.
 *
 * This file is the public half and is safe to ship to the browser. The prompts
 * and models that make each look are server-only; they live in
 * `apps/server/api/src/events/event-look-generation.ts`.
 *
 * Look keys never change: orders store them. The same looks exist as presets
 * in genfeedai/catalog (group `seasonal`) under the same keys.
 * Packs (1, 3 and 10 photos at $2.99, $4.99 and $7.99) were approved by Vincent on
 * 2026-12-10; the link lifetime is still a placeholder.
 */

export type EventSlug = 'christmas' | 'valentines-day' | OccasionSlug;

export interface EventLook {
  /** Stable, never renamed. */
  key: string;
  label: string;
  description: string;
  /** Example image shown on the landing page tile. */
  coverUrl?: string;
}

/** A pack of photos at one price: the buyer picks the looks, the photos are split across them. */
export interface EventPack {
  cents: number;
  photos: number;
}

/** A currency an event sells in. Each has its own price points: euros are never a conversion of dollars. */
export type EventCurrency = 'eur' | 'usd';

export interface EventPagePricing {
  /** Per currency, smallest pack first. */
  prices: Record<EventCurrency, readonly EventPack[]>;
}

export const CHRISTMAS_RECIPIENTS = [
  'partner',
  'kids',
  'mum',
  'parents',
  'grandparents',
  'everything',
] as const;
export type ChristmasRecipient = (typeof CHRISTMAS_RECIPIENTS)[number];

export const VALENTINES_RECIPIENTS = ['partner', 'friends', 'abroad'] as const;
export type ValentinesRecipient = (typeof VALENTINES_RECIPIENTS)[number];

/** Every recipient any event sells to; each event's own list is in its film config. */
export const FILM_RECIPIENTS = [
  ...CHRISTMAS_RECIPIENTS,
  'friends',
  'abroad',
  'siblings',
  'family',
  'host',
  'dad',
  'couple',
  'colleague',
] as const;
export type FilmRecipient = (typeof FILM_RECIPIENTS)[number];

export const FILM_TYPES = ['couple', 'two-adults', 'kids'] as const;
export type FilmType = (typeof FILM_TYPES)[number];
/** Extras chosen with the order, each at one price for every length. */
export const FILM_ORDER_ADDONS = [
  'extraPerson',
  'letter',
  'radio',
  'book',
] as const;
/**
 * Every extra an order can hold. `format` films the finished story again in the
 * other format, priced by its length. `song` is no longer sold; an order
 * that paid for one keeps it.
 */
export const FILM_ADDONS = [...FILM_ORDER_ADDONS, 'song', 'format'] as const;
export type FilmAddon = (typeof FILM_ADDONS)[number];
/** Upright for phones or wide for TV: a film is drawn and filmed in one of them. */
export const FILM_FORMATS = ['portrait', 'landscape'] as const;
export type FilmFormat = (typeof FILM_FORMATS)[number];
export const FILM_ASPECT_RATIOS = {
  portrait: '9:16',
  landscape: '16:9',
} as const satisfies Record<FilmFormat, string>;
export const FILM_TIERS = ['classic', 'extended', 'keepsake'] as const;
export type FilmTier = (typeof FILM_TIERS)[number];
export interface EventFilmConfig {
  /** Who the event's pages offer a film for. */
  recipients: readonly FilmRecipient[];
  /** The films the event sells. Each has a preset `<presetPrefix>-<type>`. */
  types: readonly FilmType[];
  presetPrefix: string;
  tiers: Record<
    FilmTier,
    {
      seconds: number;
      scenes: number;
      prices: Record<EventCurrency, number>;
      /** The same story filmed again in the other format. */
      formatPrices: Record<EventCurrency, number>;
    }
  >;
  addons: Record<Exclude<FilmAddon, 'format'>, Record<EventCurrency, number>>;
  sampleUrl: string | null;
  /**
   * Orders paid before this arrive in time. Later orders are sold without that promise.
   * Null when the event never promises an arrival date.
   */
  cutoff: string | null;
}

/** Story length and price; the same for every event. */
export const FILM_TIER_DETAILS: EventFilmConfig['tiers'] = {
  classic: {
    seconds: 90,
    scenes: 12,
    prices: { eur: 3990, usd: 3999 },
    formatPrices: { eur: 1990, usd: 1999 },
  },
  extended: {
    seconds: 120,
    scenes: 16,
    prices: { eur: 4990, usd: 4999 },
    formatPrices: { eur: 2490, usd: 2499 },
  },
  keepsake: {
    seconds: 180,
    scenes: 24,
    prices: { eur: 5990, usd: 5999 },
    formatPrices: { eur: 3490, usd: 3499 },
  },
};

export const CHRISTMAS_FILM: EventFilmConfig & { cutoff: string } = {
  recipients: CHRISTMAS_RECIPIENTS,
  types: FILM_TYPES,
  presetPrefix: 'christmas-film',
  tiers: FILM_TIER_DETAILS,
  addons: {
    extraPerson: { eur: 490, usd: 499 },
    letter: { eur: 990, usd: 999 },
    radio: { eur: 1290, usd: 1299 },
    book: { eur: 1490, usd: 1499 },
    song: { eur: 2390, usd: 2399 },
  },
  sampleUrl:
    'https://cdn.genfeed.ai/assets/events/christmas/film/sample/christmas-film-sample-en.mp4',
  cutoff: '2026-12-24T09:00:00Z',
};

/** Same films and prices as Christmas, without the children's film and its audio. */
export const VALENTINES_FILM: EventFilmConfig = {
  ...CHRISTMAS_FILM,
  recipients: VALENTINES_RECIPIENTS,
  types: ['couple', 'two-adults'],
  presetPrefix: 'valentines-film',
  sampleUrl: null,
  cutoff: '2027-02-13T11:00:00Z',
};

/** The film that suits a recipient. */
export function filmTypeFor(recipient: FilmRecipient): FilmType {
  if (recipient === 'partner' || recipient === 'couple') return 'couple';
  return recipient === 'kids' ? 'kids' : 'two-adults';
}

const EVERYONE = [
  'parents',
  'grandparents',
  'kids',
  'partner',
  'siblings',
  'family',
  'abroad',
] as const;
const THANKSGIVING = [
  'parents',
  'grandparents',
  'partner',
  'host',
  'friends',
  'kids',
  'abroad',
] as const;

/** Occasions that sell the same films at the same prices and never promise an arrival date. */
const OCCASIONS = {
  anniversary: {
    label: 'Anniversary',
    recipients: ['partner', 'parents', 'grandparents'],
  },
  birthday: { label: 'Birthday', recipients: [...EVERYONE, 'friends'] },
  diwali: { label: 'Diwali', recipients: EVERYONE },
  easter: { label: 'Easter', recipients: ['kids', 'family', 'grandparents'] },
  'eid-al-adha': { label: 'Eid al-Adha', recipients: EVERYONE },
  'eid-al-fitr': { label: 'Eid al-Fitr', recipients: EVERYONE },
  'fathers-day': {
    label: "Father's Day",
    recipients: ['dad', 'grandparents', 'family'],
  },
  hanukkah: { label: 'Hanukkah', recipients: [...EVERYONE, 'friends'] },
  'mothers-day': {
    label: "Mother's Day",
    recipients: ['mum', 'grandparents', 'family'],
  },
  'new-baby': {
    label: 'New baby',
    recipients: ['parents', 'grandparents', 'siblings'],
  },
  'pet-memorial': { label: 'Pet memorial', recipients: ['family', 'friends'] },
  retirement: {
    label: 'Retirement',
    recipients: ['colleague', 'parents', 'friends'],
  },
  thanksgiving: { label: 'Thanksgiving', recipients: THANKSGIVING },
  'thanksgiving-ca': {
    label: 'Canadian Thanksgiving',
    recipients: THANKSGIVING,
  },
  wedding: { label: 'Wedding', recipients: ['couple', 'partner', 'friends'] },
} as const satisfies Record<
  string,
  { label: string; recipients: readonly FilmRecipient[] }
>;
type OccasionSlug = keyof typeof OCCASIONS;

function occasionPage(slug: OccasionSlug): EventPageConfig {
  const { label } = OCCASIONS[slug];
  const recipients: readonly FilmRecipient[] = OCCASIONS[slug].recipients;
  return {
    slug,
    label,
    film: {
      ...CHRISTMAS_FILM,
      recipients,
      types: FILM_TYPES.filter((type) =>
        recipients.some((recipient) => filmTypeFor(recipient) === type),
      ),
      presetPrefix: `${slug}-film`,
      sampleUrl: null,
      cutoff: null,
    },
    ...FILMS_ONLY,
  };
}

export function filmTier(value: string): FilmTier {
  const tier = FILM_TIERS.find((key) => key === value);
  if (!tier) throw new Error('Unknown film tier');
  return tier;
}

export function filmSceneCount(tier: string): number {
  return FILM_TIER_DETAILS[filmTier(tier)].scenes;
}

/** Whether the event sells this film to this recipient. */
export function filmOffered(
  config: EventFilmConfig,
  type: FilmType,
  recipient: FilmRecipient,
): boolean {
  return config.types.includes(type) && config.recipients.includes(recipient);
}

export function filmFormat(value: string): FilmFormat {
  const format = FILM_FORMATS.find((key) => key === value);
  if (!format) throw new Error('Unknown film format');
  return format;
}

export function otherFilmFormat(format: FilmFormat): FilmFormat {
  return format === 'portrait' ? 'landscape' : 'portrait';
}

export function filmAddonPrice(
  config: EventFilmConfig,
  currency: EventCurrency,
  tier: FilmTier,
  key: FilmAddon,
) {
  return key === 'format'
    ? config.tiers[tier].formatPrices[currency]
    : config.addons[key][currency];
}

/** What a checkout costs: the film with its extras, or only extras once it is paid. */
export function filmPrice(
  config: EventFilmConfig,
  currency: EventCurrency,
  { isPaid, tier }: { isPaid: boolean; tier: FilmTier },
  addons: readonly FilmAddon[],
  extraPeople: number,
) {
  return addons.reduce(
    (total, key) =>
      total +
      filmAddonPrice(config, currency, tier, key) *
        (key === 'extraPerson' ? extraPeople : 1),
    isPaid ? 0 : config.tiers[tier].prices[currency],
  );
}

/** The other format is sold once the buyer has seen the film; everything else goes into it. */
export function filmAddonOpen(key: FilmAddon, phase: string) {
  return key === 'format'
    ? phase === 'ready'
    : phase !== 'ready' && FILM_ORDER_ADDONS.some((sold) => sold === key);
}

export function filmAddonAllowed(key: FilmAddon, type: FilmType) {
  return key === 'radio'
    ? type === 'kids'
    : key !== 'letter' || type !== 'kids';
}

export interface EventFilmView {
  slug: EventSlug;
  names: string[];
  tier: FilmTier;
  phase: string;
  filmType: FilmType;
  addons: FilmAddon[];
  extraPeople: number;
  /** Pet names; absent from an API deployed before pets existed. */
  pets?: string[];
  hasLetter: boolean;
  /** The format the buyer chose; `videoUrl` is that film. */
  format: FilmFormat;
  files: Partial<Record<'book' | 'radio' | 'song' | 'print', string>>;

  failureKind?: string | null;
  posterUrl?: string;
  videoUrl?: string;
  /** The film in the other format, once it is bought and made. */
  otherVideoUrl?: string;
  /** Attribution the score's licence asks for, shown beside the downloads. */
  musicCredit?: string;
  reviewUntil?: string;
  regenerations: number;
  purchase?: { amountCents: number; addons: FilmAddon[] };
  scenes?: { id: string; narration: string; url: string }[];
  paid: boolean;
  amountCents: number;
  currency: EventCurrency;
  unsubscribed: boolean;
}

export interface EventPageConfig {
  film: EventFilmConfig;
  slug: EventSlug;
  label: string;
  pricing: EventPagePricing;
  /** Days the private photo link works. */
  linkTtlDays: number;
  looks: EventLook[];
}

/** Films only: no photo packs, so no looks. */
const FILMS_ONLY: Pick<EventPageConfig, 'linkTtlDays' | 'looks' | 'pricing'> = {
  pricing: { prices: { eur: [], usd: [] } },
  linkTtlDays: 30,
  looks: [],
};

export const EVENT_PAGES: Record<EventSlug, EventPageConfig> = {
  christmas: {
    slug: 'christmas',
    film: CHRISTMAS_FILM,
    label: 'Christmas',
    pricing: {
      prices: {
        eur: [
          { cents: 299, photos: 1 },
          { cents: 499, photos: 3 },
          { cents: 799, photos: 10 },
        ],
        usd: [
          { cents: 299, photos: 1 },
          { cents: 499, photos: 3 },
          { cents: 799, photos: 10 },
        ],
      },
    },
    linkTtlDays: 30,
    looks: [
      {
        key: 'christmas-card',
        label: 'Christmas card',
        description: 'Red and gold studio portrait',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-card-3.webp',
      },
      {
        key: 'christmas-fireside',
        label: 'Cozy fireside',
        description: 'Warm light, knit blanket',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-fireside-3.webp',
      },
      {
        key: 'christmas-santa-hat-selfie',
        label: 'Santa hat selfie',
        description: 'Bright, playful, made to share',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-santa-hat-selfie-3.webp',
      },
      {
        key: 'christmas-snow-globe',
        label: 'Snow globe',
        description: 'You inside a winter scene',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-snow-globe-3.webp',
      },
      {
        key: 'christmas-ugly-sweater',
        label: 'Ugly sweater',
        description: 'The family chat favourite',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-ugly-sweater-3.webp',
      },
      {
        key: 'christmas-winter-walk',
        label: 'Winter walk',
        description: 'Snowy street at dusk',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/christmas-winter-walk-3.webp',
      },
    ],
  },
  'valentines-day': {
    slug: 'valentines-day',
    film: VALENTINES_FILM,
    label: "Valentine's Day",
    ...FILMS_ONLY,
  },
  anniversary: occasionPage('anniversary'),
  birthday: occasionPage('birthday'),
  diwali: occasionPage('diwali'),
  easter: occasionPage('easter'),
  'eid-al-adha': occasionPage('eid-al-adha'),
  'eid-al-fitr': occasionPage('eid-al-fitr'),
  'fathers-day': occasionPage('fathers-day'),
  hanukkah: occasionPage('hanukkah'),
  'mothers-day': occasionPage('mothers-day'),
  'new-baby': occasionPage('new-baby'),
  'pet-memorial': occasionPage('pet-memorial'),
  retirement: occasionPage('retirement'),
  thanksgiving: occasionPage('thanksgiving'),
  'thanksgiving-ca': occasionPage('thanksgiving-ca'),
  wedding: occasionPage('wedding'),
};

export const EVENT_SLUGS = Object.keys(EVENT_PAGES) as EventSlug[];

export function isEventSlug(value: string): value is EventSlug {
  const slugs: readonly string[] = EVENT_SLUGS;
  return slugs.includes(value);
}

/** The pages in these languages sell in euros; every other page sells in dollars. */
const EURO_LOCALES: readonly string[] = ['de', 'es', 'fr'];

export function getEventCurrency(locale: string): EventCurrency {
  return EURO_LOCALES.includes(locale) ? 'eur' : 'usd';
}

/** The packs sold in this currency, smallest first. */
export function getEventPacks(
  config: EventPageConfig,
  currency: EventCurrency,
): readonly EventPack[] {
  return config.pricing.prices[currency];
}

/** The pack with exactly this many photos, or undefined when the event does not sell one. */
export function findEventPack(
  config: EventPageConfig,
  photos: number,
  currency: EventCurrency,
): EventPack | undefined {
  return getEventPacks(config, currency).find((pack) => pack.photos === photos);
}

/** Most looks a pack can cover: one photo per look at least, and never more looks than the event has. */
export function getEventPackMaxLooks(
  config: EventPageConfig,
  pack: EventPack,
): number {
  return Math.min(pack.photos, config.looks.length);
}

/**
 * Splits a pack's photos across the chosen looks as evenly as possible; the
 * first looks take the extra photos. 10 photos over 6 looks is 2, 2, 2, 2, 1, 1.
 */
export function splitEventPhotos(
  lookKeys: readonly string[],
  photos: number,
): Array<{ count: number; lookKey: string }> {
  if (lookKeys.length === 0 || photos <= 0) {
    return [];
  }
  const base = Math.floor(photos / lookKeys.length);
  const extra = photos % lookKeys.length;
  return lookKeys.map((lookKey, index) => ({
    count: base + (index < extra ? 1 : 0),
    lookKey,
  }));
}
