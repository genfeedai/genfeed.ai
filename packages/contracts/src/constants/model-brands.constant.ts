export type ModelBrandIconKey =
  | 'anthropic'
  | 'argil'
  | 'bfl'
  | 'bytedance'
  | 'deepseek'
  | 'elevenlabs'
  | 'fal'
  | 'flux'
  | 'genfeed'
  | 'google'
  | 'heygen'
  | 'higgsfield'
  | 'ideogram'
  | 'kling'
  | 'leonardo'
  | 'mureka'
  | 'pixverse'
  | 'recraft'
  | 'stability'
  | 'vidu'
  | 'voyager'
  | 'luma'
  | 'meta'
  | 'minimax'
  | 'moonshot'
  | 'openai'
  | 'openrouter'
  | 'pruna'
  | 'qwen'
  | 'replicate'
  | 'runway'
  | 'topaz'
  | 'wan'
  | 'xai';

export interface ModelBrandConfig {
  label: string;
  color: string;
  iconKey?: ModelBrandIconKey;
}

/**
 * Keyed by the slug in front of the slash in a model key, so this covers both
 * the generation catalogue (`black-forest-labs/…`) and the agent chat catalogue
 * (`anthropic/…`, `deepseek/…`). A prefix missing here renders as a
 * grey title-cased fallback via `getBrandConfig`.
 */
export const MODEL_BRANDS: Record<string, ModelBrandConfig> = {
  anthropic: { color: '#D97757', iconKey: 'anthropic', label: 'Anthropic' },
  argil: { color: '#7C3AED', iconKey: 'argil', label: 'Argil' },
  'black-forest-labs': { color: '#8B5CF6', iconKey: 'bfl', label: 'BFL' },
  bytedance: { color: '#00F0FF', iconKey: 'bytedance', label: 'ByteDance' },
  deepseek: { color: '#4F46E5', iconKey: 'deepseek', label: 'DeepSeek' },
  'deepseek-ai': { color: '#4F46E5', iconKey: 'deepseek', label: 'DeepSeek' },
  elevenlabs: {
    color: '#6B7280',
    iconKey: 'elevenlabs',
    label: 'ElevenLabs',
  },
  'fal-ai': { color: '#06B6D4', iconKey: 'fal', label: 'Fal' },
  'genfeed-ai': { color: '#3B82F6', iconKey: 'genfeed', label: 'Genfeed' },
  google: { color: '#4285F4', iconKey: 'google', label: 'Google' },
  heygen: { color: '#00C2FF', iconKey: 'heygen', label: 'HeyGen' },
  higgsfield: {
    color: '#EC4899',
    iconKey: 'higgsfield',
    label: 'Higgsfield',
  },
  'higgsfield-ai': {
    color: '#EC4899',
    iconKey: 'higgsfield',
    label: 'Higgsfield',
  },
  'ideogram-ai': { color: '#FF6B35', iconKey: 'ideogram', label: 'Ideogram' },
  kwaivgi: { color: '#FF2D55', iconKey: 'kling', label: 'Kling' },
  leonardoai: { color: '#6B7280', iconKey: 'leonardo', label: 'Leonardo' },
  mureka: { color: '#6B7280', iconKey: 'mureka', label: 'Mureka' },
  pixverse: { color: '#6B7280', iconKey: 'pixverse', label: 'PixVerse' },
  'recraft-ai': { color: '#6B7280', iconKey: 'recraft', label: 'Recraft' },
  sdxl: { color: '#6B7280', iconKey: 'stability', label: 'SDXL' },
  vidu: { color: '#6B7280', iconKey: 'vidu', label: 'Vidu' },
  voyager: { color: '#D4A017', iconKey: 'voyager', label: 'Voyager' },
  luma: { color: '#7C3AED', iconKey: 'luma', label: 'Luma' },
  meta: { color: '#0668E1', iconKey: 'meta', label: 'Meta' },
  minimax: { color: '#F97316', iconKey: 'minimax', label: 'MiniMax' },
  moonshotai: { color: '#16A34A', iconKey: 'moonshot', label: 'Moonshot' },
  openai: { color: '#10A37F', iconKey: 'openai', label: 'OpenAI' },
  openrouter: { color: '#8B5CF6', iconKey: 'openrouter', label: 'OpenRouter' },
  prunaai: { color: '#10B981', iconKey: 'pruna', label: 'Pruna' },
  qwen: { color: '#6366F1', iconKey: 'qwen', label: 'Qwen' },
  replicate: { color: '#D97706', iconKey: 'replicate', label: 'Replicate' },
  runwayml: { color: '#00D4FF', iconKey: 'runway', label: 'Runway' },
  topazlabs: { color: '#F59E0B', iconKey: 'topaz', label: 'Topaz' },
  'wan-video': { color: '#EC4899', iconKey: 'wan', label: 'Wan' },
  'x-ai': { color: '#FFFFFF', iconKey: 'xai', label: 'xAI' },
};

export const COST_TIER_DISPLAY: Record<
  string,
  { symbol: string; colorClass: string }
> = {
  high: { colorClass: 'bg-destructive/10 text-destructive', symbol: '$$$' },
  low: { colorClass: 'bg-success/10 text-success', symbol: '$' },
  medium: { colorClass: 'bg-warning/10 text-warning', symbol: '$$' },
};

/**
 * Catalog keys that have no `provider/` prefix. Map them to a real brand
 * instead of dumping every leftover into an "Unknown" bucket.
 */
const MODEL_KEY_BRAND_ALIASES: Record<string, string> = {
  'klingai-v2': 'kwaivgi',
};

const FALLBACK_BRAND_LABELS: Record<string, string> = {
  leonardoai: 'Leonardo',
  mureka: 'Mureka',
  nateraw: 'Nateraw',
  pixverse: 'PixVerse',
  'recraft-ai': 'Recraft',
  sdxl: 'SDXL',
  vidu: 'Vidu',
};

/**
 * The catalog spells a few vendors two ways — `fal/…` alongside `fal-ai/…`,
 * `xai/…` alongside `x-ai/…`. Without this the same vendor renders as two
 * separate brands wherever the catalog is grouped.
 */
const BRAND_SLUG_ALIASES: Record<string, string> = {
  fal: 'fal-ai',
  higgsfield: 'higgsfield-ai',
  xai: 'x-ai',
};

export function extractBrandFromKey(modelKey: string): string {
  if (MODEL_BRANDS[modelKey]) {
    return modelKey;
  }

  const aliasedBrand = MODEL_KEY_BRAND_ALIASES[modelKey];
  if (aliasedBrand) {
    return aliasedBrand;
  }

  const slashIndex = modelKey.indexOf('/');
  if (slashIndex > 0) {
    const prefix = modelKey.substring(0, slashIndex);
    return BRAND_SLUG_ALIASES[prefix] ?? prefix;
  }

  return BRAND_SLUG_ALIASES[modelKey] ?? modelKey;
}

/** Hosts that run other companies' models under their own key prefix. */
const HOSTING_BRANDS: ReadonlySet<string> = new Set(['fal-ai', 'replicate']);

/** How a hosted key names the family of a maker that has its own brand. */
const MAKER_BY_FAMILY: ReadonlyArray<readonly [RegExp, string]> = [
  [/^kling/, 'kwaivgi'],
  [/^(flux|fast-flux)/, 'black-forest-labs'],
  [/^(seedance|seedream)/, 'bytedance'],
  [/^(gpt|sora)/, 'openai'],
  [/^(gemini|imagen|lyria|nano-banana|veo)/, 'google'],
  [/^(eleven-labs|elevenlabs)/, 'elevenlabs'],
  [/^luma/, 'luma'],
  [/^recraft/, 'recraft-ai'],
  [/^runway/, 'runwayml'],
  [/^topaz/, 'topazlabs'],
  [/^ideogram/, 'ideogram-ai'],
  [/^(wan|happywan)/, 'wan-video'],
];

/**
 * The company that made a model, for its logo. `extractBrandFromKey` answers
 * with the key's prefix, which for `fal/kling/…` is the host, not Kling.
 */
export function extractMakerFromKey(modelKey: string): string {
  const brand = extractBrandFromKey(modelKey);
  if (MODEL_BRANDS[brand] && !HOSTING_BRANDS.has(brand)) return brand;
  const [, family = '', ...rest] = modelKey.split('/');
  if (MODEL_BRANDS[family]) return family;
  const maker = MAKER_BY_FAMILY.find(([pattern]) => pattern.test(family))?.[1];
  if (maker) return maker;
  // `fal/microsoft/…`: a maker without artwork still beats the host's logo.
  return modelKey.startsWith('fal/') && rest.length ? family : brand;
}

export function getBrandConfig(brandSlug: string): ModelBrandConfig {
  return (
    MODEL_BRANDS[brandSlug] ?? {
      color: '#6B7280',
      label:
        FALLBACK_BRAND_LABELS[brandSlug] ??
        brandSlug.charAt(0).toUpperCase() + brandSlug.slice(1),
    }
  );
}
