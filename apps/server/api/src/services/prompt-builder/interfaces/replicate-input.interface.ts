/**
 * Replicate model input type system.
 *
 * Provides typed interfaces for each Replicate model's expected input,
 * replacing `Record<string, unknown>` throughout the prompt builder system.
 *
 * Organization:
 * - Base: shared fields across all/most models
 * - Image: per-model input shapes for image generation
 * - Video: per-model input shapes for video generation
 * - Text: per-model input shapes for LLM/text generation
 * - Media: per-model input shapes for music/upscale operations
 */

/** Fields shared by most image generation models */
interface BaseImageInput extends Record<string, unknown> {
  prompt: string;
  aspect_ratio: string;
}

/** Fields shared by most video generation models */
interface BaseVideoInput extends Record<string, unknown> {
  prompt: string;
}

/** Google Imagen 3/3 Fast/4/4 Fast/4 Ultra */
export interface ImagenInput extends BaseImageInput {
  output_format: string;
  safety_filter_level: string;
}

/** Google Nano Banana (standard) */
export interface NanoBananaInput extends BaseImageInput {
  output_format: string;
  image_input?: string[];
}

/** Google Nano Banana Pro */
export interface NanoBananaProInput extends BaseImageInput {
  output_format: string;
  safety_filter_level: string;
  resolution?: string;
  image_input?: string[];
}

/** Google Nano Banana 2 */
export interface NanoBanana2Input extends BaseImageInput {
  output_format: string;
  resolution?: string;
  image_input?: string[];
  google_search?: boolean;
  image_search?: boolean;
  transparent_background?: boolean;
}

/** Google Nano Banana 2 Lite */
export interface NanoBanana2LiteInput extends BaseImageInput {
  output_format: string;
  image_input?: string[];
}

/** Ideogram Character */
export interface IdeogramCharacterInput extends BaseImageInput {
  character_reference_image: string;
  magic_prompt_option: string;
  seed?: number;
  resolution?: string;
}

/** Ideogram V3 (Balanced/Quality/Turbo) */
export interface IdeogramV3Input extends BaseImageInput {
  magic_prompt_option: string;
  seed?: number;
  resolution?: string;
  image?: string;
}

/** ByteDance SeeDream 4 */
export interface SeeDream4Input extends BaseImageInput {
  enhance_prompt: boolean;
  image_input?: string[];
}

/** ByteDance SeeDream 4.5 */
export interface SeeDream45Input extends BaseImageInput {
  size: string;
  image_input?: string[];
}

/** ByteDance Seedream 5 Pro */
export interface SeeDream5ProInput extends BaseImageInput {
  size?: string;
  image_input?: string[];
  output_format?: string;
}

/** FLUX 1.1 Pro */
export interface Flux11ProInput extends BaseImageInput {
  output_format: string;
  output_quality: number;
  prompt_upsampling: boolean;
  safety_tolerance: number;
  seed?: number;
  image_prompt?: string;
  width?: number;
  height?: number;
}

/** FLUX 2 Dev */
export interface Flux2DevInput extends BaseImageInput {
  disable_safety_checker: boolean;
  go_fast: boolean;
  output_format: string;
  output_quality: number;
  seed?: number;
  input_images?: string[];
  width?: number;
  height?: number;
}

/** FLUX 2 Pro */
export interface Flux2ProInput extends BaseImageInput {
  output_format: string;
  output_quality: number;
  safety_tolerance: number;
  seed?: number;
  resolution?: string;
  input_images?: string[];
  width?: number;
  height?: number;
}

/** FLUX 2 Flex */
export interface Flux2FlexInput extends BaseImageInput {
  guidance: number;
  output_format: string;
  output_quality: number;
  prompt_upsampling: boolean;
  safety_tolerance: number;
  steps: number;
  seed?: number;
  resolution?: string;
  input_images?: string[];
  width?: number;
  height?: number;
}

/** FLUX Kontext Pro */
export interface FluxKontextProInput extends BaseImageInput {
  output_format: string;
  prompt_upsampling: boolean;
  safety_tolerance: number;
  seed?: number;
  input_image?: string;
}

/** FLUX Schnell */
export interface FluxSchnellInput extends BaseImageInput {
  disable_safety_checker: boolean;
  go_fast: boolean;
  num_inference_steps: number;
  num_outputs: number;
  output_format: string;
  output_quality: number;
  seed?: number;
}

/** Qwen Image */
export interface QwenImageInput extends BaseImageInput {
  disable_safety_checker: boolean;
  enhance_prompt: boolean;
  go_fast: boolean;
  guidance: number;
  negative_prompt: string;
  num_inference_steps: number;
  output_format: string;
  output_quality: number;
  seed?: number;
  image?: string;
  strength?: number;
}

/** RunwayML Gen4 Image Turbo */
export interface Gen4ImageTurboInput extends BaseImageInput {
  resolution: string;
  seed?: number;
  reference_images?: string[];
}

/** Luma Reframe Image */
export interface LumaReframeImageInput extends BaseImageInput {
  image: string | undefined;
  model: string;
}

/** Luma Reframe Video */
export interface LumaReframeVideoInput extends Record<string, unknown> {
  aspect_ratio: string;
  prompt: string;
  video: string | undefined;
}

/** Generic image model input — used for auto-discovered models without dedicated builders */
export interface GenericImageInput extends BaseImageInput {
  output_format?: string;
  seed?: number;
  safety_filter_level?: string;
  resolution?: string;
  image_input?: string[];
  input_images?: string[];
  reference_images?: string[];
  input_image?: string;
  image?: string;
}

// Union of all image model inputs
import type { Flux2KleinInput } from '@api/services/prompt-builder/builders/replicate/flux-2-klein.builder';
import type { Flux3ImageInput } from '@api/services/prompt-builder/builders/replicate/flux-3-image.builder';

export type ReplicateImageInput =
  | Flux2KleinInput
  | Flux3ImageInput
  | ImagenInput
  | NanoBananaInput
  | NanoBananaProInput
  | NanoBanana2Input
  | NanoBanana2LiteInput
  | IdeogramCharacterInput
  | IdeogramV3Input
  | SeeDream4Input
  | SeeDream45Input
  | SeeDream5ProInput
  | Flux11ProInput
  | Flux2DevInput
  | Flux2ProInput
  | Flux2FlexInput
  | FluxKontextProInput
  | FluxSchnellInput
  | QwenImageInput
  | Gen4ImageTurboInput
  | LumaReframeImageInput
  | LumaReframeVideoInput
  | GenericImageInput;

/** OpenAI Sora 2 */
export interface Sora2Input extends BaseVideoInput {
  aspect_ratio: string;
  seconds: number;
  input_reference?: string;
}

/** OpenAI Sora 2 Pro */
export interface Sora2ProInput extends BaseVideoInput {
  aspect_ratio: string;
  resolution: string;
  seconds: number;
  input_reference?: string;
}

/** Google Veo 2 */
export interface Veo2Input extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  seed: number;
  image?: string;
}

/** Google Veo 3 / 3 Fast */
export interface Veo3Input extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  generate_audio: boolean;
  negative_prompt: string;
  resolution: string;
  seed: number;
  image?: string;
}

/** Google Veo 3.1 */
export interface Veo31Input extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  generate_audio: boolean;
  negative_prompt: string;
  resolution: string;
  seed?: number;
  image?: string;
  last_frame?: string;
  reference_images?: string[];
}

/** Google Veo 3.1 Fast */
export interface Veo31FastInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  generate_audio: boolean;
  negative_prompt: string;
  resolution: string;
  seed?: number;
  image?: string;
  last_frame?: string;
}

/** WAN Video 2.2 I2V Fast */
export interface WanVideoInput extends BaseVideoInput {
  aspect_ratio: string;
  disable_safety_checker: boolean;
  frames_per_second: number;
  go_fast: boolean;
  image: string;
  num_frames: number;
  resolution: string;
  sample_shift: number;
  last_image?: string;
  seed?: number;
}

/** Kwaivgi Kling V2.1 */
export interface KlingV21Input extends BaseVideoInput {
  duration: number;
  mode: string;
  start_image: string;
  negative_prompt?: string;
  end_image?: string;
}

/** Kwaivgi Kling V2.1 Master / V2.5 Turbo Pro */
export interface KlingMasterInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  negative_prompt?: string;
  start_image?: string;
}

/** Kwaivgi Kling V1.6 Pro */
export interface KlingV16ProInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  negative_prompt?: string;
  start_image?: string;
  end_image?: string;
  reference_images?: string[];
}

/** PrunaAI P-Video (text/image/audio → video) */
export interface PVideoInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  resolution?: string;
  fps?: number;
  draft?: boolean;
  prompt_upsampling?: boolean;
  seed?: number;
  image?: string;
  audio?: string;
}

/** PrunaAI P-Video 2 Pro (text/image → video), billed by mode and resolution */
export interface PVideo2ProInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  image?: string;
  mode: 'cost' | 'quality' | 'speed';
  prompt_upsampler: 'max' | 'off' | 'turbo';
  resolution: string;
  seed?: number;
}

/** Kwaivgi Kling V3 Video */
export interface KlingV3VideoInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  mode: string;
  generate_audio?: boolean;
  negative_prompt?: string;
  start_image?: string;
  end_image?: string;
}

/** Kwaivgi Kling 4.0 */
export interface KlingV4VideoInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  resolution?: string;
  start_image?: string;
  end_image?: string;
  reference_images?: string[];
  reference_videos?: string[];
}

/** Kwaivgi Kling 4.0 Flash */
export interface KlingV4FlashVideoInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  start_image?: string;
  reference_images?: string[];
  reference_videos?: string[];
}

/** Kwaivgi Kling V3 Omni Video */
export interface KlingV3OmniVideoInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  mode: string;
  generate_audio?: boolean;
  keep_original_sound?: boolean;
  negative_prompt?: string;
  start_image?: string;
  end_image?: string;
  reference_images?: string[];
  reference_video?: string;
  video_reference_type?: string;
}

/** Kwaivgi Kling Avatar V2 */
export interface KlingAvatarV2Input extends Record<string, unknown> {
  image: string;
  audio: string;
  prompt?: string;
}

// Union of all video model inputs
/** ByteDance Seedance 2.0 / 2.0 Fast / 2.5 */
export interface Seedance2Input extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  generate_audio?: boolean;
  resolution?: string;
  seed?: number;
  /** Start frame for this shot. Not an identity reference. */
  image?: string;
  /** Seedance 2.5 last-frame control for image-to-video. */
  last_frame?: string;
  /**
   * Identity stills (character, product, style sheets) sent alongside the
   * start frame — up to 9 on the 2.0 family and 30 on 2.5 (#4652).
   */
  reference_images?: string[];
  video?: string;
  audio?: string;
}

/** MiniMax H3, H3 Lite and H3 Highspeed multimodal video generation */
export interface MinimaxH3Input extends BaseVideoInput {
  duration: number;
  ratio: string;
  reference_audio_urls: string[];
  reference_image_urls: string[];
  reference_video_urls: string[];
  /** Absent for H3 Highspeed, which renders 768P only. */
  resolution?: '480P' | '768P' | '2K';
  first_frame_image?: string;
  last_frame_image?: string;
}

/** PixVerse V6 */
export interface PixVerseV6Input extends BaseVideoInput {
  aspect_ratio: string;
  duration?: number;
  generate_audio_switch?: boolean;
  generate_multi_clip_switch?: boolean;
  image?: string;
  last_frame_image?: string;
  negative_prompt?: string;
  seed?: number;
}

/** xAI Grok Imagine Video */
export interface GrokImagineVideoInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  resolution: '480p' | '720p';
  image?: string;
}

/** RunwayML Gen 4.5 */
export interface Gen45Input extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  image?: string;
  seed?: number;
}

/** Kwaivgi Kling V2.6 */
export interface KlingV26Input extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  generate_audio?: boolean;
  negative_prompt?: string;
  start_image?: string;
  seed?: number;
}

/** Kwaivgi Kling O1 (video editing) */
export interface KlingO1Input extends BaseVideoInput {
  duration: number;
  reference_images?: string[];
  keep_audio?: boolean;
  seed?: number;
}

/** Minimax Hailuo 2.3 */
export interface Hailuo23Input extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  resolution?: string;
  image?: string;
  seed?: number;
}

/** Minimax Hailuo 2.3 Fast (image-to-video; first_frame_image is required) */
export interface Hailuo23FastInput extends Record<string, unknown> {
  prompt: string;
  first_frame_image: string;
  duration: number;
  resolution?: string;
  prompt_optimizer?: boolean;
}

/** Vidu Q3 Pro / Turbo */
export interface ViduQ3Input extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  resolution?: string;
  generate_audio?: boolean;
  start_image?: string;
  end_image?: string;
  seed?: number;
}

/** WAN Video 2.7 T2V */
export interface Wan27T2VInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  resolution?: string;
  negative_prompt?: string;
  seed?: number;
}

/** Alibaba Wan 3.0 (text-to-video, or image-to-video with a first frame) */
export interface Wan3Input extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  image?: string;
  resolution?: string;
  negative_prompt?: string;
  seed?: number;
}

/**
 * Alibaba HappyWan (text-to-video, first/last frame image-to-video, or up to
 * 50 reference images with native audio; frames cannot combine with references).
 */
export interface HappyWanInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  first_frame_image?: string;
  generate_audio?: boolean;
  last_frame_image?: string;
  reference_images?: string[];
  resolution: string;
  task_type?: 'auto' | 'reference' | 'edit' | 'extend';
}

/** Google Veo 3.1 Lite */
export interface Veo31LiteInput extends BaseVideoInput {
  aspect_ratio: string;
  duration: number;
  resolution: string;
  image?: string;
  seed?: number;
}

/**
 * A Replicate video model approved from the provider list, with no dedicated
 * builder. Only fields its schema declares are sent; image fields vary by
 * model, so they are added by name.
 */
export interface GenericVideoInput extends Record<string, unknown> {
  prompt: string;
  aspect_ratio?: string;
  duration?: number;
  negative_prompt?: string;
  resolution?: string;
  seed?: number;
}

export type ReplicateVideoInput =
  | Sora2Input
  | Sora2ProInput
  | Veo2Input
  | Veo3Input
  | Veo31Input
  | Veo31FastInput
  | WanVideoInput
  | KlingV21Input
  | KlingMasterInput
  | KlingV16ProInput
  | PVideoInput
  | PVideo2ProInput
  | KlingV3VideoInput
  | KlingV4VideoInput
  | KlingV4FlashVideoInput
  | KlingV3OmniVideoInput
  | KlingAvatarV2Input
  | Seedance2Input
  | MinimaxH3Input
  | PixVerseV6Input
  | GrokImagineVideoInput
  | Gen45Input
  | KlingV26Input
  | KlingO1Input
  | Hailuo23Input
  | Hailuo23FastInput
  | ViduQ3Input
  | Wan27T2VInput
  | Wan3Input
  | HappyWanInput
  | Veo31LiteInput
  | GenericVideoInput;

/** DeepSeek R1 */
export interface DeepSeekR1Input extends Record<string, unknown> {
  frequency_penalty: number;
  max_tokens: number;
  presence_penalty: number;
  prompt: string;
  temperature: number;
  top_p: number;
}

/** OpenAI GPT 5.2 */
export interface GPT52Input extends Record<string, unknown> {
  max_completion_tokens: number;
  prompt: string;
  system_prompt?: string;
  image_input?: string[];
}

/** Anthropic Claude 4.5 Sonnet */
interface Claude45SonnetInput extends Record<string, unknown> {
  max_tokens: number;
  prompt: string;
  system_prompt?: string;
  temperature?: number;
}

/** OpenAI GPT Image 1.5 */
export interface GPTImage15Input extends Record<string, unknown> {
  aspect_ratio: string;
  prompt: string;
  output_format?: string;
  input_images?: string[];
  number_of_images?: number;
}

/** Google Gemini 2.5 Flash */
export interface Gemini25FlashInput extends Record<string, unknown> {
  max_output_tokens: number;
  prompt: string;
  temperature: number;
  top_p: number;
  system_instruction?: string;
  images?: string[];
}

/** Google Gemini 3 Pro */
export interface Gemini3ProInput extends Record<string, unknown> {
  max_output_tokens: number;
  prompt: string;
  temperature: number;
  top_p: number;
  system_instruction?: string;
  thinking_level?: 'low' | 'high';
  images?: string[];
}

/** Meta Llama 3.1 405B Instruct */
export interface Llama31405BInput extends Record<string, unknown> {
  frequency_penalty: number;
  max_tokens: number;
  presence_penalty: number;
  prompt: string;
  temperature: number;
  top_k: number;
  top_p: number;
  system_prompt?: string;
}

// Union of all text model inputs
export interface OpenRouterChatInput extends Record<string, unknown> {
  max_tokens: number;
  messages: Array<{ content: string; role: 'assistant' | 'system' | 'user' }>;
  temperature: number;
}

export type ReplicateTextInput =
  | DeepSeekR1Input
  | GPT52Input
  | Claude45SonnetInput
  | GPTImage15Input
  | Gemini25FlashInput
  | Gemini3ProInput
  | Llama31405BInput
  | OpenRouterChatInput;

/** Meta MusicGen */
export interface MusicGenInput extends Record<string, unknown> {
  classifier_free_guidance: number;
  continuation: boolean;
  continuation_start: number;
  duration: number;
  model_version: string;
  normalization_strategy: string;
  output_format: string;
  prompt: string;
  seed: number;
  temperature: number;
  top_k: number;
  top_p: number;
}

/** Topaz Image Upscale */
export interface TopazImageUpscaleInput extends Record<string, unknown> {
  enhance_model: string;
  face_enhancement: boolean;
  face_enhancement_creativity: number;
  face_enhancement_strength: number;
  image: string | undefined;
  output_format: string;
  subject_detection: string;
  upscale_factor: string;
}

/** Topaz Video Upscale */
export interface TopazVideoUpscaleInput extends Record<string, unknown> {
  target_fps: number | undefined;
  target_resolution: string | undefined;
  video: string | undefined;
}

/** ByteDance vCube video upscaler */
export interface BytedanceVideoUpscalerInput extends Record<string, unknown> {
  processing_type?: 'standard' | 'pro';
  scene?: 'aigc' | 'short_series' | 'ugc' | 'old_film' | 'common';
  target_fps?: number;
  target_resolution?: string;
  video: string | undefined;
}

// Union of all media model inputs
export type ReplicateMediaInput =
  | MusicGenInput
  | TopazImageUpscaleInput
  | TopazVideoUpscaleInput
  | BytedanceVideoUpscalerInput;

/** Trained (custom/finetuned) model input */
export interface TrainedModelInput extends Record<string, unknown> {
  aspect_ratio: string;
  disable_safety_checker: boolean;
  num_outputs: number;
  output_format: string;
  output_quality: number;
  prompt: string;
  seed?: number;
  image?: string;
}

/**
 * Union of all possible Replicate model input types.
 * Used as the return type of `buildPrompt()` across the builder hierarchy.
 */
export interface CrunPromptInput extends Record<string, unknown> {
  prompt: string;
}

export type ReplicateInput =
  | CrunPromptInput
  | ReplicateImageInput
  | ReplicateVideoInput
  | ReplicateTextInput
  | ReplicateMediaInput
  | TrainedModelInput;

/** Variables passed to Handlebars templates for prompt rendering */
export interface PromptTemplateVariables extends Record<string, unknown> {
  prompt: string;
  width: number;
  height: number;
  resolution: string;
  subject?: string;
  action?: string;
  mood?: string;
  style?: string;
  camera?: string;
  cameraMovement?: string;
  lens?: string;
  scene?: string;
  lighting?: string;
  speech?: string;
  duration?: number;
  sounds?: string;
  brandName?: string;
  brandDescription?: string;
  brandText?: string;
  brandTone?: string;
  brandVoice?: string;
  brandAudience?: string;
  brandValues?: string;
  brandTaglines?: string;
  brandHashtags?: string;
}

/** Return shape of PromptBuilderService.buildPrompt() */
export interface PromptBuilderResult {
  input: ReplicateInput;
  templateUsed?: string;
  templateVersion?: number;
  systemPrompt?: string;
}
