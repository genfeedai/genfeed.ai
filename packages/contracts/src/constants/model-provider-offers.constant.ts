/** Reviewed equivalence, never inferred from display labels. */
export const MODEL_PROVIDER_ASSOCIATIONS = [
  {
    modelKey: 'bytedance/seedance-2.0',
    executionModelKey: 'beatapi/seedance-2',
    provider: 'beatapi',
    endpoint: 'seedance-2',
  },
  {
    modelKey: 'bytedance/seedance-2.0-fast',
    executionModelKey: 'beatapi/seedance-2-fast',
    provider: 'beatapi',
    endpoint: 'seedance-2-fast',
  },
  {
    modelKey: 'bytedance/seedance-2.0-mini',
    executionModelKey: 'beatapi/seedance-2-mini',
    provider: 'beatapi',
    endpoint: 'seedance-2-mini',
  },
  {
    modelKey: 'bytedance/seedance-2.5',
    executionModelKey: 'beatapi/seedance-2.5',
    provider: 'beatapi',
    endpoint: 'seedance-2.5',
  },
  {
    modelKey: 'minimax/h3',
    executionModelKey: 'beatapi/minimax-h3',
    provider: 'beatapi',
    endpoint: 'minimax-h3',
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
  // FLUX.1 [schnell] on fal: reviewed against fal's live OpenAPI and
  // fal.ai/models/fal-ai/flux/schnell ($0.003/MP, 2026-12-09).
  {
    modelKey: 'black-forest-labs/flux-schnell',
    executionModelKey: 'fal-ai/flux/schnell',
    provider: 'fal',
    endpoint: 'fal-ai/flux/schnell',
  },
  // FLUX.2 Klein 4B on fal: reviewed against fal's live OpenAPI and
  // fal.ai/models/fal-ai/flux-2/klein/4b ($0.009/MP, 2026-12-09).
  {
    modelKey: 'black-forest-labs/flux-2-klein-4b',
    executionModelKey: 'fal-ai/flux-2/klein/4b',
    provider: 'fal',
    endpoint: 'fal-ai/flux-2/klein/4b',
  },
  // MiniMax Hailuo 2.3 Fast (768p image-to-video) on fal: reviewed against
  // fal's live OpenAPI and model page ($0.19 for 6s, $0.32 for 10s, 2026-12-09).
  {
    modelKey: 'minimax/hailuo-2.3-fast',
    executionModelKey: 'fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video',
    provider: 'fal',
    endpoint: 'fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video',
  },
  // Sync Lipsync 2 on fal: reviewed against fal's live OpenAPI and model page
  // ($3.00/min = $0.05/s, matching Replicate, 2026-12-09).
  {
    modelKey: 'sync/lipsync-2',
    executionModelKey: 'fal-ai/sync-lipsync/v2',
    provider: 'fal',
    endpoint: 'fal-ai/sync-lipsync/v2',
  },
] as const;
