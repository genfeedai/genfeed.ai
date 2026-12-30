import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

const NON_ALPHANUMERIC_CHARS_PATTERN = /[^a-z0-9\s]/g;
const WHITESPACE_RUN_PATTERN = /\s+/;
const MAX_QUERY_TERMS = 5;
const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'your',
  'our',
  'that',
  'from',
  'using',
]);

/**
 * The YouTube search of one brand: the keywords it saved for trends, else words
 * of its description. Undefined when the brand has neither or does not exist in
 * the organization, so there is nothing to search for.
 */
export const readBrandYoutubeQuery = traced(
  'readBrandYoutubeQuery',
  async (
    prisma: PrismaService,
    organizationId: string,
    brandId: string,
  ): Promise<string | undefined> => {
    const [brand, preferences] = await Promise.all([
      prisma.brand.findFirst({
        select: { description: true },
        where: { id: brandId, organizationId, isDeleted: false },
      }),
      prisma.trendPreferences.findFirst({
        select: { config: true },
        where: { brandId, organizationId, isDeleted: false },
      }),
    ]);
    if (!brand) return undefined;
    const config = preferences?.config;
    const keywords =
      config &&
      typeof config === 'object' &&
      !Array.isArray(config) &&
      Array.isArray(config.keywords)
        ? config.keywords.filter(
            (word): word is string =>
              typeof word === 'string' && Boolean(word.trim()),
          )
        : [];
    if (keywords.length) return keywords.slice(0, MAX_QUERY_TERMS).join('|');
    const words = (brand.description ?? '')
      .toLowerCase()
      .replace(NON_ALPHANUMERIC_CHARS_PATTERN, ' ')
      .split(WHITESPACE_RUN_PATTERN)
      .filter(
        (word) => (word.length > 2 || word === 'ai') && !STOP_WORDS.has(word),
      );
    return [...new Set(words)].slice(0, MAX_QUERY_TERMS).join(' ') || undefined;
  },
);
