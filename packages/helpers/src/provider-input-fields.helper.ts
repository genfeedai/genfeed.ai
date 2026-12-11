/**
 * Which inputs of a provider model schema the prompt bar and the generic
 * prompt builders understand. One list for the server (which fills a
 * discovered model's capability columns) and the admin (which flags the
 * inputs a new model has that nobody can set).
 */

/** Single-image and array fields that carry reference or first-frame images. */
export const PROVIDER_REFERENCE_IMAGE_KEYS = [
  'image',
  'image_url',
  'images',
  'image_urls',
  'image_input',
  'input_image',
  'input_images',
  'reference_images',
  'reference_image_urls',
  'start_image',
  'start_image_url',
  'first_frame_url',
  'first_frame_image',
] as const;

export const PROVIDER_END_FRAME_KEYS = [
  'end_image_url',
  'last_frame_image',
  'last_frame',
  'end_image',
  'last_frame_url',
] as const;

/**
 * Video inputs a provider accepts. They are read so the operator sees them,
 * never switched on from the schema: input-video seconds are billed apart
 * from the output and are not priced yet.
 */
export const PROVIDER_VIDEO_INPUT_KEYS = [
  'video',
  'video_url',
  'input_video',
  'reference_videos',
  'reference_video_urls',
] as const;

/** Inputs that have their own prompt-bar control. */
const CONTROL_KEYS: ReadonlySet<string> = new Set([
  'aspect_ratio',
  'duration',
  'generate_audio',
  'image_size',
  'num_images',
  'resolution',
  ...PROVIDER_REFERENCE_IMAGE_KEYS,
  ...PROVIDER_END_FRAME_KEYS,
]);

/**
 * Inputs the platform fills itself or that never need a value from the
 * person: the prompt, output tuning, safety switches and transport flags.
 */
const PLATFORM_KEYS: ReadonlySet<string> = new Set([
  'enable_safety_checker',
  'go_fast',
  'guidance',
  'guidance_scale',
  'negative_prompt',
  'num_inference_steps',
  'num_outputs',
  'output_format',
  'output_quality',
  'prompt',
  'quality',
  'safety_filter_level',
  'safety_tolerance',
  'seed',
  'sync_mode',
  'text',
  'webhook',
  'webhook_events_filter',
]);

export type ProviderInputFieldKind = 'control' | 'platform' | 'unmapped';

export interface ProviderInputField {
  kind: ProviderInputFieldKind;
  name: string;
  /** Required and without a default: a run fails until someone supplies it. */
  isRequiredWithoutDefault: boolean;
}

export interface ProviderInputFieldReport {
  fields: ProviderInputField[];
  /** Inputs nothing in the prompt bar or the builders can set. */
  unmapped: ProviderInputField[];
  /** Unmapped inputs a run cannot do without. */
  blocking: ProviderInputField[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Sort every top-level input of a provider schema into: has a prompt-bar
 * control, filled by the platform, or unmapped. Reads names and the
 * `required` / `default` markers only, so a schema with unresolved `$ref`s
 * classifies the same as an inlined one.
 */
export function classifyProviderInputFields(
  schema: Record<string, unknown> | null | undefined,
): ProviderInputFieldReport {
  const properties = isRecord(schema?.properties) ? schema.properties : {};
  const required = new Set(
    Array.isArray(schema?.required) ? schema.required.map(String) : [],
  );
  const fields = Object.entries(properties).map(
    ([name, property]): ProviderInputField => {
      const definition = isRecord(property) ? property : {};
      // `audio` is a switch on some models and a file on others.
      const isAudioSwitch = name === 'audio' && definition.type === 'boolean';
      const kind: ProviderInputFieldKind =
        CONTROL_KEYS.has(name) || isAudioSwitch
          ? 'control'
          : PLATFORM_KEYS.has(name)
            ? 'platform'
            : 'unmapped';
      return {
        isRequiredWithoutDefault:
          required.has(name) && definition.default === undefined,
        kind,
        name,
      };
    },
  );
  const unmapped = fields.filter((field) => field.kind === 'unmapped');
  return {
    blocking: unmapped.filter((field) => field.isRequiredWithoutDefault),
    fields,
    unmapped,
  };
}
