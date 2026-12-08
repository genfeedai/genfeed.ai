/** Reviewed equivalence, never inferred from display labels. */
export const MODEL_PROVIDER_ASSOCIATIONS = [
  {
    modelKey: 'kwaivgi/kling-v3-video',
    executionModelKey: 'kie/kling-3.0',
    provider: 'kie',
    endpoint: 'kling-3.0/video',
  },
  // MiniMax H3 on kie, reviewed against kie's OpenAPI for both endpoints
  // (2026-11-23). kie splits H3 by start: text-to-video needs an aspect ratio,
  // image-to-video takes first and last frames and has none. The input adapter
  // refuses reference images, videos and audio (kie bills reference seconds
  // and images past the fifth), so those requests stay on Replicate.
  {
    modelKey: 'minimax/h3',
    executionModelKey: 'kie/minimax-h3-text-to-video',
    provider: 'kie',
    endpoint: 'minimax-h3/text-to-video',
  },
  {
    modelKey: 'minimax/h3',
    executionModelKey: 'kie/minimax-h3-image-to-video',
    provider: 'kie',
    endpoint: 'minimax-h3/image-to-video',
  },
  // Wan 3.0 on kie, reviewed against kie's OpenAPI (2026-11-23): one endpoint
  // that picks its mode from the media given. The input adapter refuses a
  // negative prompt and turned-off prompt expansion, which kie has no field
  // for, so those requests stay on Replicate. Since the Replicate rate fell to
  // $0.035 / $0.07 / $0.14 (2026-11-24), kie's $0.04 / $0.08 / $0.16 is 14%
  // dearer at every resolution, so the cheapest-offer rule keeps Wan 3.0 on
  // Replicate even with the kie routing switch on. Turning kie on covers
  // MiniMax H3, Seedance 2.0 Fast and Kling 3.0; it moves no Wan 3.0 traffic.
  {
    modelKey: 'alibaba/wan-3',
    executionModelKey: 'kie/wan-3-0-video',
    provider: 'kie',
    endpoint: 'wan/3-0-video',
  },
  // Seedance 2.0 Fast on kie, reviewed against kie's OpenAPI (2026-11-23). The
  // input adapter refuses reference media (kie bills reference video seconds)
  // and a seed (kie has none), so those requests stay on Replicate. Seedance
  // 2.0 and 2.5 are dearer on kie than on Replicate and get no offer.
  {
    modelKey: 'bytedance/seedance-2.0-fast',
    executionModelKey: 'kie/seedance-2-fast',
    provider: 'kie',
    endpoint: 'bytedance/seedance-2-fast',
  },
  // Seedance 2.0, 2.0 Fast and 2.0 Mini on Fliq, reviewed against
  // letsfliq.com/docs and letsfliq.com/models (2026-12-07). Fliq's list prices
  // are 12 to 20% under Replicate's, so the cheapest-offer rule routes every
  // matching request there once the Fliq routing switch is on. The input
  // adapter offers text-to-video only: frames and reference media (billed per
  // second of input video), a seed (Fliq has none) and 4K stay on Replicate.
  {
    modelKey: 'bytedance/seedance-2.0',
    executionModelKey: 'fliq/seedance-2-0',
    provider: 'fliq',
    endpoint: 'dreamina-seedance-2-0-260128',
  },
  {
    modelKey: 'bytedance/seedance-2.0-fast',
    executionModelKey: 'fliq/seedance-2-0-fast',
    provider: 'fliq',
    endpoint: 'dreamina-seedance-2-0-fast-260128',
  },
  {
    modelKey: 'bytedance/seedance-2.0-mini',
    executionModelKey: 'fliq/seedance-2-0-mini',
    provider: 'fliq',
    endpoint: 'dreamina-seedance-2-0-mini-260615',
  },
  // Kling 3.0 on fal: one endpoint per tier (Replicate's `mode`) and per text
  // or image start, reviewed against fal's OpenAPI and Replicate's schema
  // (2026-11-04). The input adapter refuses an offer whose tier or start does
  // not match the request, so only the matching endpoint is ever quoted. 4K
  // stays on Replicate: fal charges the same flat rate there.
  {
    modelKey: 'kwaivgi/kling-v3-video',
    executionModelKey: 'fal-ai/kling-video/v3/pro',
    provider: 'fal',
    endpoint: 'fal-ai/kling-video/v3/pro/text-to-video',
  },
  {
    modelKey: 'kwaivgi/kling-v3-video',
    executionModelKey: 'fal-ai/kling-video/v3/pro/image-to-video',
    provider: 'fal',
    endpoint: 'fal-ai/kling-video/v3/pro/image-to-video',
  },
  {
    modelKey: 'kwaivgi/kling-v3-video',
    executionModelKey: 'fal-ai/kling-video/v3/standard/text-to-video',
    provider: 'fal',
    endpoint: 'fal-ai/kling-video/v3/standard/text-to-video',
  },
  {
    modelKey: 'kwaivgi/kling-v3-video',
    executionModelKey: 'fal-ai/kling-video/v3/standard/image-to-video',
    provider: 'fal',
    endpoint: 'fal-ai/kling-video/v3/standard/image-to-video',
  },
  {
    // Both are Google's Nano Banana 2 (fal describes its endpoint as such,
    // checked 2026-11-01). fal's text-to-image endpoint has no reference-image
    // input, so a request with reference images stays on Replicate.
    modelKey: 'google/nano-banana-2',
    executionModelKey: 'fal-ai/nano-banana-2',
    provider: 'fal',
    endpoint: 'fal-ai/nano-banana-2',
  },
  {
    // Both are Recraft V4 Pro text-to-image at a flat $0.25 per image.
    modelKey: 'recraft-ai/recraft-v4-pro',
    executionModelKey: 'fal-ai/recraft/v4/pro',
    provider: 'fal',
    endpoint: 'fal-ai/recraft/v4/pro/text-to-image',
  },
  {
    // Both are PixVerse V6 text-to-video; fal prices by resolution and audio
    // per second from its model page. fal's text endpoint has no image input,
    // so an image-to-video request stays on Replicate.
    modelKey: 'pixverse/pixverse-v6',
    executionModelKey: 'fal-ai/pixverse/v6',
    provider: 'fal',
    endpoint: 'fal-ai/pixverse/v6/text-to-video',
  },
  // Seedream 5.5 on Fliq, reviewed against letsfliq.com/models/seedream-5.5
  // (2026-12-07), built from the docs with no live call yet. Fliq's 2K tier is
  // $0.035 against fal's $0.0405 above 2.61 megapixels, so the input adapter
  // offers only 2.61 to 4.5 megapixel requests at a listed ratio, always at
  // the 2K tier, and declines references and a seed. Smaller requests stay on
  // fal, where $0.03 is cheaper.
  {
    modelKey: 'fal-ai/seedream-5.5',
    executionModelKey: 'fliq/seedream-5-5',
    provider: 'fliq',
    endpoint: 'dola-seedream-5-5-261028',
  },
  // HappyWan on fal: split by task (text-to-video, image-to-video with
  // start/end frames, reference-to-video with reference images), reviewed
  // against fal's live OpenAPI and Replicate's schema (2026-12-08). Both list
  // $0.05 / $0.10 / $0.20 per second at 480p / 720p / 1080p with audio
  // included, so whichever provider is cheaper or active wins and the other
  // serves as automatic fallback.
  {
    modelKey: 'alibaba/happywan',
    executionModelKey: 'fal/alibaba/happy-wan/text-to-video',
    provider: 'fal',
    endpoint: 'alibaba/happy-wan/text-to-video',
  },
  {
    modelKey: 'alibaba/happywan',
    executionModelKey: 'fal/alibaba/happy-wan/image-to-video',
    provider: 'fal',
    endpoint: 'alibaba/happy-wan/image-to-video',
  },
  {
    modelKey: 'alibaba/happywan',
    executionModelKey: 'fal/alibaba/happy-wan/reference-to-video',
    provider: 'fal',
    endpoint: 'alibaba/happy-wan/reference-to-video',
  },
] as const;
