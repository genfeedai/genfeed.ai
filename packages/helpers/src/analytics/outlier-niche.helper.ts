import {
  OUTLIER_NICHES,
  type OutlierNiche,
} from '@genfeedai/contracts/interfaces';

/**
 * Hashtag rules per niche (#12356): a tag matches a niche when it equals one
 * of its words, or, for a word of five letters or more, contains it (`#fitnessjourney`).
 * Shorter words only match whole, so `#ai` never matches `#paid`. Tags that
 * name no niche (`#fyp`, `#viral`) match nothing. A niche is added to the
 * list in `@genfeedai/contracts` and its rules here, in the same commit.
 */
const OUTLIER_NICHE_WORDS: Readonly<Record<OutlierNiche, readonly string[]>> = {
  ai: [
    'ai',
    'aitools',
    'chatgpt',
    'artificialintelligence',
    'machinelearning',
    'aiart',
    'aivideo',
    'aiinfluencer',
    'llm',
    'automation',
  ],
  beauty: [
    'beauty',
    'makeup',
    'skincare',
    'skin',
    'hairstyle',
    'haircare',
    'nails',
    'grwm',
    'cosmetics',
  ],
  business: [
    'business',
    'entrepreneur',
    'startup',
    'smallbusiness',
    'marketing',
    'sidehustle',
    'ecommerce',
    'sales',
    'saas',
    'founder',
  ],
  education: [
    'learn',
    'education',
    'studytok',
    'study',
    'learnontiktok',
    'booktok',
    'history',
    'science',
    'language',
  ],
  entertainment: [
    'entertainment',
    'comedy',
    'funny',
    'humor',
    'meme',
    'skit',
    'movie',
    'film',
    'music',
    'dance',
    'celebrity',
  ],
  fashion: [
    'fashion',
    'outfit',
    'ootd',
    'streetwear',
    'thrift',
    'sneakers',
    'lookbook',
  ],
  finance: [
    'finance',
    'money',
    'investing',
    'investment',
    'stocks',
    'crypto',
    'bitcoin',
    'personalfinance',
    'budget',
    'trading',
    'wealth',
  ],
  fitness: [
    'fitness',
    'gym',
    'workout',
    'bodybuilding',
    'running',
    'yoga',
    'pilates',
    'crossfit',
    'gains',
    'training',
  ],
  food: [
    'food',
    'recipe',
    'cooking',
    'foodie',
    'baking',
    'mealprep',
    'restaurant',
    'dinner',
    'vegan',
    'coffee',
  ],
  gaming: [
    'gaming',
    'gamer',
    'videogames',
    'minecraft',
    'fortnite',
    'playstation',
    'xbox',
    'esports',
    'twitch',
  ],
  health: [
    'health',
    'wellness',
    'mentalhealth',
    'nutrition',
    'meditation',
    'sleep',
    'healing',
    'selfcare',
    'diet',
    'weightloss',
  ],
  home: [
    'home',
    'homedecor',
    'interiordesign',
    'diy',
    'organization',
    'cleaning',
    'gardening',
    'renovation',
    'furniture',
    'realestate',
  ],
  lifestyle: [
    'lifestyle',
    'dayinmylife',
    'vlog',
    'minimalism',
    'aesthetic',
    'productivity',
    'morningroutine',
    'routine',
  ],
  parenting: [
    'parenting',
    'mom',
    'momlife',
    'dad',
    'baby',
    'toddler',
    'newborn',
    'pregnancy',
    'motherhood',
  ],
  pets: [
    'pets',
    'dog',
    'dogs',
    'puppy',
    'cat',
    'cats',
    'kitten',
    'dogsoftiktok',
    'catsoftiktok',
    'doglover',
    'petcare',
  ],
  travel: [
    'travel',
    'traveltok',
    'vacation',
    'wanderlust',
    'trip',
    'hotel',
    'backpacking',
    'roadtrip',
    'tourism',
  ],
};

const MIN_PARTIAL_WORD_LENGTH = 5;
const NON_WORD = /[^\p{L}\p{N}]/gu;

function normalizeTag(tag: string): string {
  return tag.toLowerCase().replace(NON_WORD, '');
}

function matchesNiche(tag: string, niche: OutlierNiche): boolean {
  return OUTLIER_NICHE_WORDS[niche].some(
    (word) =>
      tag === word ||
      (word.length >= MIN_PARTIAL_WORD_LENGTH && tag.includes(word)),
  );
}

function scoreNiches(
  tags: readonly string[],
): { niche: OutlierNiche; score: number }[] {
  const normalized = tags.map(normalizeTag).filter(Boolean);
  return OUTLIER_NICHES.map((niche) => ({
    niche,
    score: normalized.filter((tag) => matchesNiche(tag, niche)).length,
  }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
}

/** Every niche the tags name, the most named first. */
export function matchOutlierNiches(tags: readonly string[]): OutlierNiche[] {
  return scoreNiches(tags).map(({ niche }) => niche);
}

export interface ClassifyOutlierNicheOptions {
  /**
   * Fewest tags that must name the winning niche. A creator's own posts need
   * a few; a brand's own keywords need one.
   */
  minMatches?: number;
}

/**
 * The niche a set of hashtags points to, or null when no niche has enough
 * matching tags or two niches tie for the lead. Each tag counts once for each
 * niche it matches; repeats of a tag across posts count, so a creator's usual
 * subject outweighs one off-topic post.
 */
export function classifyOutlierNiche(
  tags: readonly string[],
  options: ClassifyOutlierNicheOptions = {},
): OutlierNiche | null {
  const minMatches = options.minMatches ?? 3;
  const [best, next] = scoreNiches(tags);
  if (!best || best.score < minMatches || best.score === next?.score) {
    return null;
  }
  return best.niche;
}

const NON_TOPIC_TEXT = /https?:\/\/\S+|@\S+|\S*…$/giu;
const CAPTION_WORDS = /[\p{L}\p{N}]+/gu;

/** Keep short terms whole. Check compact phrases such as "machine learning" too. */
export function postMatchesOutlierNiche(
  niche: OutlierNiche,
  caption: string | null,
  hashtags: readonly string[],
): boolean {
  if (hashtags.some((tag) => matchesNiche(normalizeTag(tag), niche)))
    return true;
  const words =
    caption?.toLowerCase().replace(NON_TOPIC_TEXT, ' ').match(CAPTION_WORDS) ??
    [];
  const vocabulary = OUTLIER_NICHE_WORDS[niche];
  return words.some(
    (word, index) =>
      vocabulary.includes(word) ||
      vocabulary.includes(word + (words[index + 1] ?? '')),
  );
}
