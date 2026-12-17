import { z } from 'zod';

/**
 * Languages content can be translated into, as ISO 639-1 codes. The presenter
 * voices of long-form videos speak all of them.
 */
export const CONTENT_LANGUAGES = [
  'en',
  'es',
  'fr',
  'de',
  'it',
  'pt',
  'nl',
  'pl',
  'tr',
  'ja',
  'ko',
  'zh',
  'hi',
  'ar',
] as const;

export const contentLanguageSchema = z.enum(CONTENT_LANGUAGES);

export type ContentLanguage = z.infer<typeof contentLanguageSchema>;
