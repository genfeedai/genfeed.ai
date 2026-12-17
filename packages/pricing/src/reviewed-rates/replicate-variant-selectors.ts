import type {
  ReplicateVariantSelector,
  VariantScalar,
} from '@genfeedai/contracts/interfaces';

const field = (
  fieldName: string,
  valueMap: Record<string, VariantScalar>,
  criterionTitle = 'model variant',
  selectorKey = 'model_variant',
): ReplicateVariantSelector => ({
  criterionTitle,
  selectorKey,
  derive: { kind: 'field', field: fieldName, valueMap },
});
const identity = (...values: string[]): Record<string, VariantScalar> =>
  Object.fromEntries(values.map((value) => [value, value]));
const veo = [
  field('generate_audio', { true: 'with_audio', false: 'without_audio' }),
];
const gpt = [field('quality', identity('auto', 'low', 'medium', 'high'))];
const gpt25 = [
  field('quality', identity('auto', 'low', 'medium', 'high', 'xhigh', 'max')),
];
const seedance: ReplicateVariantSelector[] = [
  {
    criterionTitle: 'model variant',
    selectorKey: 'model_variant',
    derive: {
      kind: 'presence',
      field: 'reference_videos',
      whenPresent: 'video_in',
      whenAbsent: 'non_video_in',
    },
  },
];
const audio = field(
  'generate_audio',
  { true: true, false: false },
  'with audio',
  'with_audio',
);
const kling3 = [field('mode', identity('standard', 'pro', '4k')), audio];
const klingMotionControl = [field('mode', identity('std', 'pro'))];

/** Public schema + billingConfig evidence verified 2026-10-05; no prices or margins. */
export const REPLICATE_VARIANT_SELECTORS: Readonly<
  Record<string, readonly ReplicateVariantSelector[]>
> = {
  'google/veo-3': veo,
  'google/veo-3-fast': veo,
  'google/veo-3.1': veo,
  'google/veo-3.1-fast': veo,
  'openai/gpt-image-1.5': gpt,
  'openai/gpt-image-2': gpt,
  'xai/grok-imagine-image-2': [field('quality', identity('low', 'medium'))],
  'openai/sora-2-pro': [
    field('resolution', {
      standard: 'sora-2-pro-standard',
      high: 'sora-2-pro-high',
    }),
  ],
  'openai/gpt-image-2.5-flare': gpt25,
  'openai/gpt-image-2.5-sunburst': gpt25,
  'ideogram-ai/ideogram-character': [
    field('rendering_speed', {
      Default: 'DEFAULT',
      Turbo: 'TURBO',
      Quality: 'QUALITY',
    }),
  ],
  'black-forest-labs/flux-2-dev': [
    field('go_fast', { true: 'go_fast', false: 'regular' }),
  ],
  // Public schema and billingConfig, 2026-10-07: draft and continuation rates.
  'black-forest-labs/flux-3': [
    {
      criterionTitle: 'model variant',
      selectorKey: 'model_variant',
      derive: {
        kind: 'composite',
        parts: [
          { field: 'start_video', mode: 'presence' },
          { field: 'draft', mode: 'value' },
        ],
        cases: [
          { when: [false, false], selector: 't2v_i2v' },
          { when: [false, true], selector: 't2v_i2v_draft' },
          { when: [true, false], selector: 'v2v' },
          { when: [true, true], selector: 'v2v_draft' },
        ],
      },
    },
  ],
  // Public schema and billingConfig, 2026-10-09.
  'bytedance/seedance-2.0': seedance,
  'bytedance/seedance-2.0-fast': seedance,
  'bytedance/seedance-2.0-mini': seedance,
  'bytedance/seedance-2.5': seedance,
  // Public schema and billingConfig, 2026-10-29: video input is priced as its
  // own tier, for reference_videos and source-video base_video edits.
  'kwaivgi/kling-v4.0': [
    {
      criterionTitle: 'model variant',
      selectorKey: 'model_variant',
      derive: {
        kind: 'composite',
        parts: [
          { field: 'reference_videos', mode: 'presence' },
          { field: 'base_video', mode: 'presence' },
        ],
        cases: [
          { when: [false, false], selector: 'no-video-input' },
          { when: [true, false], selector: 'video-input' },
          { when: [false, true], selector: 'video-input' },
          { when: [true, true], selector: 'video-input' },
        ],
      },
    },
  ],
  'kwaivgi/kling-v4-flash': [
    {
      criterionTitle: 'model variant',
      selectorKey: 'model_variant',
      derive: {
        kind: 'composite',
        parts: [
          { field: 'reference_videos', mode: 'presence' },
          { field: 'base_video', mode: 'presence' },
        ],
        cases: [
          { when: [false, false], selector: 'no-video-input' },
          { when: [true, false], selector: 'video-input' },
          { when: [false, true], selector: 'video-input' },
          { when: [true, true], selector: 'video-input' },
        ],
      },
    },
  ],
  // Public schema and billingConfig, 2026-10-29: Replicate bills by tier,
  // output resolution and a frame-rate band (30 fps or below, above 30 fps).
  'bytedance/video-upscaler': [
    field('processing_type', identity('standard', 'pro')),
    field(
      'target_fps',
      {
        '24': 'up-to-30',
        '30': 'up-to-30',
        '60': 'above-30',
        '120': 'above-30',
      },
      'target frames per second',
      'target_fps_band',
    ),
  ],
  'kwaivgi/kling-v2.1': [field('mode', identity('standard', 'pro'))],
  'kwaivgi/kling-v2.6': [audio],
  'kwaivgi/kling-v3-video': kling3,
  'kwaivgi/kling-v3-omni-video': kling3,
  'kwaivgi/kling-avatar-v2': [field('mode', identity('std', 'pro'))],
  'luma/reframe-image': [
    field('model', identity('photon-flash-1', 'photon-1')),
  ],
  // Public schema and billingConfig, 2026-12-17: billed per image by mode and
  // output size. `megapixels` sets the size unless the request sends
  // `aspect_ratio: custom`, `precision: high`, a mask or a style image, which
  // our generation builders never send.
  'prunaai/p-image-2': [
    field('mode', identity('quality', 'speed', 'cost', 'max')),
    field(
      'megapixels',
      {
        '0.25': '0.25MP',
        '0.5': '0.5MP',
        '1': '1MP',
        '2': '2MP',
        '4': '4MP',
        '8': '8MP',
      },
      'target resolution',
      'target_resolution',
    ),
  ],
  'prunaai/p-video': [field('draft', { false: 'base', true: 'draft' })],
  // Public schema and billingConfig, 2026-11-24: 480p, 768p, 1080p, 2k and 4k
  // tiers per mode; 1080p, 2k and 4k generate at 768p and upscale.
  'prunaai/p-video-2-pro': [
    field('mode', identity('cost', 'speed', 'quality')),
  ],
  'prunaai/p-video-2': [field('draft', { false: 'base', true: 'draft' })],
  'kwaivgi/kling-v2.6-motion-control': klingMotionControl,
  'kwaivgi/kling-v3-motion-control': klingMotionControl,
  'openai/gpt-5-structured': [
    field('model', identity('gpt-5', 'gpt-5-mini', 'gpt-5-nano')),
  ],
  'wan-video/wan-2.2-i2v-fast': [
    field('interpolate_output', { false: 'base', true: 'interpolate' }),
  ],
  'pixverse/pixverse-v6': [
    field(
      'generate_audio_switch',
      { true: true, false: false },
      'with audio',
      'with_audio',
    ),
    field(
      'quality',
      identity('360p', '540p', '720p', '1080p'),
      'target resolution',
      'target_resolution',
    ),
  ],
  'ideogram-ai/ideogram-4-5': [
    {
      criterionTitle: 'model variant',
      selectorKey: 'model_variant',
      derive: {
        kind: 'composite',
        parts: [
          { field: 'quality', mode: 'value' },
          { field: 'images', mode: 'presence' },
        ],
        cases: [
          { when: ['low', false], selector: 'low' },
          { when: ['medium', false], selector: 'medium' },
          { when: ['high', false], selector: 'high' },
          { when: ['very_low', true], selector: 'very_low-with-source-images' },
          { when: ['low', true], selector: 'low-with-source-images' },
          { when: ['medium', true], selector: 'medium-with-source-images' },
          { when: ['high', true], selector: 'high-with-source-images' },
        ],
      },
    },
  ],
  // Public schema and billingConfig, 2026-10-15: standard mode bills by size.
  'bytedance/seedream-5-pro': [
    field('size', identity('1K', '2K'), 'target resolution', 'resolution'),
  ],
  'kwaivgi/kling-o1': [
    {
      criterionTitle: 'model variant',
      selectorKey: 'model_variant',
      derive: {
        kind: 'composite',
        parts: [
          { field: 'mode', mode: 'value' },
          { field: 'reference_video', mode: 'presence' },
        ],
        cases: [
          { when: ['std', false], selector: 'std' },
          { when: ['std', true], selector: 'std-with-video-input' },
          { when: ['pro', false], selector: 'pro' },
          { when: ['pro', true], selector: 'pro-with-video-input' },
        ],
      },
    },
  ],
};

/**
 * Billing tiers no request we dispatch can reach, dropped before mapping so an
 * unreachable price neither fails the refresh nor reads as a price change.
 * Each entry names the input that keeps the tier unreachable.
 */
export const REPLICATE_UNREACHABLE_BILLING_TIERS: Readonly<
  Record<
    string,
    readonly { criterionTitle: string; values: readonly VariantScalar[] }[]
  >
> = {
  // Layer decomposition needs `layer_decomposition: true`, which we never send.
  'bytedance/seedream-5-pro': [
    { criterionTitle: 'model variant', values: ['layer-small', 'layer-large'] },
  ],
  // Replicate's own fallback route; `resolution` accepts only 1K, 2K and 4K.
  'google/nano-banana-pro': [
    { criterionTitle: 'target resolution', values: ['fallback'] },
  ],
  // Replicate lists a tier, with no price, for a caller who pays OpenAI through
  // their own key. It is reachable only with `openai_api_key`, which we never send.
  'openai/sora-2': [
    { criterionTitle: 'model variant', values: ['sora-2-own-key'] },
  ],
  'openai/sora-2-pro': [
    { criterionTitle: 'model variant', values: ['sora-2-pro-own-key'] },
  ],
};

export const DERIVED_CRITERION_TITLES = [
  'model variant',
  'with audio',
  'target resolution',
] as const;
