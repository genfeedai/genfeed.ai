import { z } from 'zod';
import { GIFT_LANGUAGES, GIFT_ROUTES } from './gift-paths';

const NON_DISPLAY =
  /[<>]|https?:\/\/|(?:^|\s)\/|[\w.-]+@[\w.-]+|-----BEGIN|(?:gh[pousr]_|github_pat_|sk_live_)/i;
const publicText = z
  .string()
  .trim()
  .min(1)
  .max(1200)
  .refine((value) => !NON_DISPLAY.test(value));
const image = z
  .string()
  .max(512)
  .regex(
    /^(?:https:\/\/cdn\.genfeed\.ai)?\/assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:png|jpg|jpeg)$/,
  )
  .optional();
const heading = { title: publicText.pipe(z.string().max(180)), ogImage: image };
const recipient = z.strictObject({ ...heading, prompt: publicText });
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
  recipients: z.record(recipientKey, recipient),
});
const occasion = z.strictObject({
  slug: z.enum(GIFT_ROUTES),
  dates: z.array(z.iso.date()).max(32),
  locales: z
    .partialRecord(z.enum(GIFT_LANGUAGES), localized)
    .refine((locales) => !!locales.en),
});
const schema = z
  .strictObject({
    version: z.literal(1),
    occasions: z.array(occasion).max(GIFT_ROUTES.length),
  })
  .refine(
    ({ occasions }) =>
      new Set(occasions.map((o) => o.slug)).size === occasions.length,
  );
export type GiftManifest = z.infer<typeof schema>;
export function parseGiftManifest(raw: string): GiftManifest {
  try {
    if (Buffer.byteLength(raw) <= 1024 * 1024)
      return schema.parse(JSON.parse(raw));
  } catch {
    // Never include a parser diagnostic or input fragment in a build log.
  }
  throw new Error('Invalid gift display manifest');
}
