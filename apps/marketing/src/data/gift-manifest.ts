import { z } from 'zod';
import { GIFT_LANGUAGES, GIFT_ROUTES } from './gift-paths';

const NON_DISPLAY = /[<>]|https?:\/\/|(?:^|\s)\/|[\w.-]+@[\w.-]+|-----BEGIN|_/i;
const publicText = z
  .string()
  .trim()
  .min(1)
  .max(1200, { abort: true })
  .refine((value) => !NON_DISPLAY.test(value));
const text = (max: number) => publicText.pipe(z.string().max(max));
/** A file of the public CDN's `assets` tree, never another host or a query. */
const asset = (extensions: string) =>
  z
    .string()
    .max(512, { abort: true })
    .regex(
      new RegExp(
        `^(?:https://cdn\\.genfeed\\.ai)?/assets/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\\.(?:${extensions})$`,
      ),
    );
const picture = asset('png|jpg|jpeg|webp');
const clip = asset('mp4');
// Link previews do not accept webp, so `ogImage` stays with these three.
const heading = {
  title: text(180),
  ogImage: asset('png|jpg|jpeg').optional(),
};
const sectionHeading = { title: text(120), description: text(400).optional() };
const section = <T extends z.ZodType>(item: T, min: number, max: number) =>
  z
    .strictObject({ ...sectionHeading, items: z.array(item).min(min).max(max) })
    .optional();

/**
 * The optional parts of an event page, in page order. Every one may be left
 * out; the template closes the gap.
 */
const sections = {
  hero: z
    .strictObject({
      /** The headline, when it says more than the event's name. */
      title: text(120).optional(),
      /** The last words of the headline, set apart. */
      titleAccent: text(60).optional(),
      image: picture.optional(),
      video: clip.optional(),
      caption: text(120).optional(),
      highlights: z.array(text(120)).min(1).max(4).optional(),
    })
    // The image is the video's first frame: without it the hero starts black.
    .refine((hero) => !hero.video || !!hero.image)
    .optional(),
  gallery: section(z.strictObject({ image: picture, alt: text(200) }), 2, 9),
  clips: section(
    z.strictObject({
      video: clip,
      poster: picture,
      caption: text(120).optional(),
    }),
    1,
    4,
  ),
  cast: z
    .strictObject({
      ...sectionHeading,
      photoLabel: text(40),
      characterLabel: text(40),
      items: z
        .array(
          z.strictObject({
            name: text(80),
            photo: picture,
            character: picture,
          }),
        )
        .min(1)
        .max(3),
    })
    .optional(),
  steps: section(
    z.strictObject({
      title: text(80),
      description: text(300),
      image: picture.optional(),
    }),
    2,
    4,
  ),
  recipientsHeading: z.strictObject(sectionHeading).optional(),
  tiers: section(
    z.strictObject({
      name: text(60),
      description: text(200).optional(),
      price: text(24),
      features: z.array(text(120)).min(1).max(8),
    }),
    1,
    3,
  ),
  addOns: section(
    z.strictObject({
      name: text(80),
      description: text(200).optional(),
      price: text(24),
      image: picture.optional(),
    }),
    1,
    5,
  ),
  photoPack: z
    .strictObject({
      title: text(120),
      description: text(600),
      images: z.array(picture).min(1).max(3),
    })
    .optional(),
  faq: section(
    z.strictObject({ question: text(200), answer: text(1200) }),
    1,
    12,
  ),
  guarantee: z
    .strictObject({
      title: text(120),
      description: text(600),
      image: picture.optional(),
    })
    .optional(),
};
const recipient = z.strictObject({
  ...heading,
  prompt: publicText,
  image: picture.optional(),
});
const recipientKey = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
  .max(60)
  .refine(
    (key) =>
      ![
        'start',
        'photos',
        'thanks',
        'film',
        'constructor',
        'prototype',
      ].includes(key),
  );
const localized = z.strictObject({
  ...heading,
  description: publicText,
  example: publicText,
  /** The scene drawn from the example. */
  exampleImage: picture.optional(),
  recipients: z.record(recipientKey, recipient),
  deadlineLabel: text(120).optional(),
  ...sections,
});
const occasion = z.strictObject({
  slug: z.enum(GIFT_ROUTES),
  dates: z.array(z.iso.date()).max(32),
  deadline: z.iso.datetime({ offset: true }).optional(),
  locales: z
    .partialRecord(z.enum(GIFT_LANGUAGES), localized)
    .refine((locales) => !!locales.en),
});
const schema = z
  .strictObject({
    version: z.literal(1),
    occasions: z.array(occasion).max(GIFT_ROUTES.length),
    home: z
      .partialRecord(
        z.enum(GIFT_LANGUAGES),
        z.strictObject({ title: text(120), description: text(400) }),
      )
      .optional(),
  })
  .refine(
    ({ occasions }) =>
      new Set(occasions.map((o) => o.slug)).size === occasions.length,
  );
export type GiftManifest = z.infer<typeof schema>;
type GiftCopy = z.infer<typeof localized>;
export type GiftSections = Pick<GiftCopy, keyof typeof sections>;
export type GiftSection<K extends keyof GiftSections> = NonNullable<
  GiftSections[K]
>;
export function parseGiftManifest(raw: string): GiftManifest {
  try {
    if (Buffer.byteLength(raw) <= 1024 * 1024)
      return schema.parse(JSON.parse(raw));
  } catch {
    // Never include a parser diagnostic or input fragment in a build log.
  }
  throw new Error('Invalid gift display manifest');
}
