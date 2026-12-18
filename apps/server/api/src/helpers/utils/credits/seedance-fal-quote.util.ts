type Dimensions = readonly [number, number];
type DimensionTable = Readonly<
  Record<string, Readonly<Record<string, Dimensions>>>
>;

/** Seedance renders, and fal bills, 24 frames per second. */
export const SEEDANCE_FRAMES_PER_SECOND = 24;

const SEEDANCE_FAL_MODEL_URL_PATTERN =
  /^https:\/\/fal\.ai\/models\/(?:bytedance\/seedance-[2-9]\.\d+(?:\/(?:fast|mini|us))?|fal-ai\/bytedance\/seedance\/v1(?:\.5)?\/pro(?:\/fast)?)\/(?:text-to-video|image-to-video|reference-to-video)$/;
const SEEDANCE_FAL_VERSION_PATTERN =
  /^https:\/\/fal\.ai\/models\/bytedance\/seedance-([2-9])\.(\d+)\//;

// fal's published Seedance output sizes. Unknown/automatic shapes must not be
// priced using the caller's canvas dimensions.
const SEEDANCE_DIMENSIONS: DimensionTable = {
  '480p': {
    '21:9': [992, 432],
    '16:9': [864, 496],
    '4:3': [752, 560],
    '1:1': [640, 640],
    '3:4': [560, 752],
    '9:16': [496, 864],
  },
  '720p': {
    '21:9': [1470, 630],
    '16:9': [1280, 720],
    '4:3': [1112, 834],
    '1:1': [960, 960],
    '3:4': [834, 1112],
    '9:16': [720, 1280],
  },
  '1080p': { '16:9': [1920, 1080] },
};

// fal publishes no output sizes from 2.6 on. These give the token counts its
// estimate endpoint returns for each resolution and ratio. `auto` and unlisted
// ratios are quoted at the size with the most tokens, so the estimate never
// falls below the bill.
const SEEDANCE_2_6_DIMENSIONS: DimensionTable = {
  '720p': SEEDANCE_DIMENSIONS['720p'],
  '1080p': {
    '21:9': [2206, 946],
    '16:9': [1920, 1080],
    '4:3': [1664, 1248],
    '1:1': [1440, 1440],
    '3:4': [1248, 1664],
    '9:16': [1080, 1920],
  },
  '4k': {
    '21:9': [4398, 1886],
    '16:9': [3840, 2160],
    '4:3': [3326, 2494],
    '1:1': [2880, 2880],
    '3:4': [2494, 3326],
    '9:16': [2160, 3840],
  },
};
const SEEDANCE_2_6_LARGEST_DIMENSIONS: Readonly<Record<string, Dimensions>> = {
  '720p': [1112, 834],
  '1080p': [2206, 946],
  '4k': [3326, 2494],
};

/** A fal page of a versioned Seedance model (2.0 and later). */
export function isVersionedSeedanceFalUrl(sourceUrl: string): boolean {
  return SEEDANCE_FAL_VERSION_PATTERN.test(sourceUrl);
}

/** A fal page whose Seedance endpoint bills native video tokens. */
export function isSeedanceFalVideoUrl(sourceUrl: string): boolean {
  return SEEDANCE_FAL_MODEL_URL_PATTERN.test(sourceUrl);
}

function isSeedance26OrLater(sourceUrl: string): boolean {
  const version = SEEDANCE_FAL_VERSION_PATTERN.exec(sourceUrl);
  if (!version) return false;
  const major = Number(version[1]);
  return major > 2 || (major === 2 && Number(version[2]) >= 6);
}

/** Output size fal renders for a request, or undefined when it is unknown. */
export function seedanceFalDimensions(
  sourceUrl: string,
  resolution: unknown,
  aspect: unknown,
): Dimensions | undefined {
  if (typeof resolution !== 'string' || typeof aspect !== 'string')
    return undefined;
  if (isSeedance26OrLater(sourceUrl))
    return (
      SEEDANCE_2_6_DIMENSIONS[resolution]?.[aspect] ??
      SEEDANCE_2_6_LARGEST_DIMENSIONS[resolution]
    );
  return SEEDANCE_DIMENSIONS[resolution]?.[aspect];
}

/** Frames fal bills beyond `seconds × 24`: one from Seedance 2.6 on. */
export function seedanceFalExtraFrames(sourceUrl: string): number {
  return isSeedance26OrLater(sourceUrl) ? 1 : 0;
}
