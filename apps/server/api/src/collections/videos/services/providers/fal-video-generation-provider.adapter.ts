import {
  getFalEndpointFromModelKey,
  isFalDestination,
} from '@api/collections/models/utils/model-key.util';
import {
  MUSE_VIDEO_2_CONTINUE_ENDPOINT,
  MUSE_VIDEO_2_IMAGE_ENDPOINT,
  MUSE_VIDEO_2_REFERENCE_ENDPOINT,
  MUSE_VIDEO_2_TEXT_ENDPOINT,
  MUSE_VIDEO_2_V2V_ENDPOINT,
} from '@api/collections/videos/services/muse-video-reference-evidence.util';
import {
  HEYGEN_VIDEO_IMAGE_ENDPOINT,
  HEYGEN_VIDEO_TEXT_ENDPOINT,
  MINIMAX_H3_MAX_IMAGE_ENDPOINT,
  MINIMAX_H3_MAX_TEXT_ENDPOINT,
} from '@api/collections/videos/services/providers/fal-video-mode-endpoint.util';
import type {
  DispatchVideoGenerationParams,
  PreparedFalVideoDispatch,
  VideoGenerationProviderAdapter,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import {
  adaptFalVideoRequest,
  type FalJsonSchema,
  FalSchemaFamily,
} from '@api/services/integrations/fal/services/fal-contract';
import type { ModelProvider } from '@genfeedai/contracts';
import { ASPECT_RATIOS, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const SEEDANCE_MODEL_PATTERN =
  /^(?:bytedance\/seedance-|fal-ai\/bytedance\/seedance\/)/;
const SEEDANCE_2_5_REFERENCE_TO_VIDEO_PATTERN =
  /^bytedance\/seedance-2\.5\/(?:us\/)?reference-to-video$/;

const SEEDANCE_2_6_TEXT_ENDPOINT = getFalEndpointFromModelKey(
  MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
);
const SEEDANCE_2_6_VERSION = SEEDANCE_2_6_TEXT_ENDPOINT.slice(
  0,
  SEEDANCE_2_6_TEXT_ENDPOINT.lastIndexOf('/'),
);
const SEEDANCE_2_6_RESOLUTIONS = ['720p', '1080p', '4k'];
const SEEDANCE_2_6_UNSUPPORTED_MEDIA_FIELDS = [
  'base_video',
  'video_url',
  'video_urls',
  'reference_video_urls',
  'audio_urls',
  'reference_audio_urls',
];
const GEMINI_OMNI_FLASH_VERSION = 'google/gemini-omni-flash/v1.2';
const GEMINI_OMNI_FLASH_ENDPOINT = `${GEMINI_OMNI_FLASH_VERSION}/text-to-video`;
const GEMINI_OMNI_FLASH_RESOLUTIONS = ['360p', '720p', '1080p', '4k'];
const KLING_V4_5_TEXT_ENDPOINT = 'kling/v4.5-preview/text-to-video';
const KLING_V4_5_IMAGE_ENDPOINT = 'kling/v4.5-preview/image-to-video';
const HEYGEN_VIDEO_RESOLUTIONS = ['480p', '768p', '1080p', '2k'];

function httpsUrls(value: unknown): string[] {
  return optionalStringArray(Array.isArray(value) ? value : [value]).filter(
    (entry) => entry.startsWith('https://'),
  );
}

function closestVideoAspectRatio(
  width: number | undefined,
  height: number | undefined,
): (typeof ASPECT_RATIOS.MUSE_VIDEO_2)[number] {
  if (!width || !height || width <= 0 || height <= 0) return '16:9';
  const target = width / height;
  let best: (typeof ASPECT_RATIOS.MUSE_VIDEO_2)[number] = '16:9';
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const ratio of ASPECT_RATIOS.MUSE_VIDEO_2) {
    const [w, h] = ratio.split(':').map(Number);
    const delta = Math.abs(w / h - target);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = ratio;
    }
  }
  return best;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function optionalStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is string =>
          typeof entry === 'string' && entry.length > 0,
      )
    : [];
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function rejectSeedance26Input(detail: string): never {
  throw new BadRequestException({
    detail,
    title: 'Unsupported Seedance 2.6 input',
  });
}

function prepareSeedance26Dispatch(
  params: DispatchVideoGenerationParams,
): PreparedFalVideoDispatch {
  const { promptParams } = params;
  if (
    SEEDANCE_2_6_UNSUPPORTED_MEDIA_FIELDS.some(
      (field) => httpsUrls(promptParams[field]).length > 0,
    )
  )
    rejectSeedance26Input(
      'Seedance 2.6 accepts text and images here, not video or audio references.',
    );
  const references = [
    ...httpsUrls(promptParams.reference_images),
    ...httpsUrls(promptParams.image_urls),
  ];
  // `imageUrl` is the request's first image, whatever its role.
  const frames = [
    ...httpsUrls(promptParams.image),
    ...httpsUrls(promptParams.image_url),
    ...httpsUrls(params.imageUrl).filter((url) => !references.includes(url)),
  ];
  const images = [...new Set([...frames, ...references])];
  const [endImage] = httpsUrls(promptParams.end_image_url);
  const requestedAspectRatio = optionalString(promptParams.aspect_ratio);
  const requestedResolution = optionalString(
    promptParams.resolution,
  )?.toLowerCase();
  const input = {
    // fal takes whole seconds as a string. Always sent: its own default
    // (`auto`) lets the model pick the length, and so the price.
    duration: String(
      optionalNumber(promptParams.duration) ?? params.duration ?? 5,
    ),
    generate_audio:
      optionalBoolean(promptParams.generate_audio) ??
      optionalBoolean(promptParams.audio) ??
      true,
    prompt: optionalString(promptParams.prompt) ?? params.prompt,
    // Always sent: the reviewed rate is per resolution.
    resolution: SEEDANCE_2_6_RESOLUTIONS.includes(requestedResolution ?? '')
      ? requestedResolution
      : '720p',
  };
  if (endImage && frames.length === 0)
    rejectSeedance26Input(
      'Seedance 2.6 needs a first frame with a last frame.',
    );
  if (endImage && images.length > 1)
    rejectSeedance26Input(
      'Seedance 2.6 cannot combine a last frame with reference images.',
    );
  // A lone reference still is not an opening frame.
  if (frames.length > 0 && images.length === 1)
    return {
      endpoint: `${SEEDANCE_2_6_VERSION}/image-to-video`,
      input: {
        ...input,
        // The frame sets the shape; the endpoint accepts only `auto`.
        aspect_ratio: 'auto',
        image_url: images[0],
        ...(endImage ? { end_image_url: endImage } : {}),
      },
    };
  const aspectRatio =
    ASPECT_RATIOS.SEEDANCE.find((ratio) => ratio === requestedAspectRatio) ??
    closestVideoAspectRatio(params.width, params.height);
  if (images.length > 0)
    return {
      endpoint: `${SEEDANCE_2_6_VERSION}/reference-to-video`,
      input: { ...input, aspect_ratio: aspectRatio, image_urls: images },
    };
  return {
    endpoint: SEEDANCE_2_6_TEXT_ENDPOINT,
    input: { ...input, aspect_ratio: aspectRatio },
  };
}

export function prepareFalVideoDispatch(
  params: DispatchVideoGenerationParams,
): PreparedFalVideoDispatch {
  const endpoint = getFalEndpointFromModelKey(
    params.modelEndpoint ?? params.model,
  );
  if (endpoint === SEEDANCE_2_6_TEXT_ENDPOINT)
    return prepareSeedance26Dispatch(params);
  if (
    SEEDANCE_MODEL_PATTERN.test(endpoint) &&
    params.modelSchemaFamily &&
    params.modelInputSchema
  ) {
    const schema = params.modelInputSchema as FalJsonSchema;
    const promptParams = { ...params.promptParams };
    for (const field of [
      'resolution',
      'aspect_ratio',
      'duration',
      'generate_audio',
    ]) {
      const property = schema.properties?.[field];
      if (property?.const !== undefined) {
        promptParams[field] = property.const;
        continue;
      }
      if (promptParams[field] === undefined && property?.default !== undefined)
        promptParams[field] = property.default;
    }
    // Drafts are always 480p regardless of the requested final resolution.
    if (promptParams.draft === true) promptParams.resolution = '480p';
    const input = adaptFalVideoRequest(
      params.modelSchemaFamily as FalSchemaFamily,
      schema,
      {
        duration: params.duration,
        imageUrl: params.imageUrl,
        prompt: params.prompt,
        promptParams,
      },
    );
    if (SEEDANCE_2_5_REFERENCE_TO_VIDEO_PATTERN.test(endpoint)) {
      if (input.task === 'editing') input.duration = 'auto';
      if (input.task === 'editing' || input.task === 'extension')
        input.aspect_ratio = 'auto';
    }
    return { endpoint, input };
  }
  if (endpoint === GEMINI_OMNI_FLASH_ENDPOINT) {
    const firstImage =
      optionalString(params.promptParams.image_url) ?? params.imageUrl;
    const referenceImages = [
      ...new Set([
        firstImage,
        ...optionalStringArray(params.promptParams.image_urls),
      ]),
    ].filter((value): value is string => Boolean(value));
    const aspectRatio = optionalString(params.promptParams.aspect_ratio);
    const requestedResolution = optionalString(
      params.promptParams.resolution,
    )?.toLowerCase();
    const duration =
      optionalNumber(params.promptParams.duration) ?? params.duration;
    const input: Record<string, unknown> = {
      prompt: optionalString(params.promptParams.prompt) ?? params.prompt,
      ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      ...(duration ? { duration } : {}),
      // Always sent: the reviewed rate is per resolution, and fal's own
      // default (720p) must not decide the price.
      resolution: GEMINI_OMNI_FLASH_RESOLUTIONS.includes(
        requestedResolution ?? '',
      )
        ? requestedResolution
        : '720p',
    };
    if (referenceImages.length > 1)
      return {
        endpoint: `${GEMINI_OMNI_FLASH_VERSION}/reference-to-video`,
        input: { ...input, image_urls: referenceImages },
      };
    if (firstImage)
      return {
        endpoint: `${GEMINI_OMNI_FLASH_VERSION}/image-to-video`,
        input: { ...input, image_url: firstImage },
      };
    return { endpoint, input };
  }
  if (endpoint === KLING_V4_5_TEXT_ENDPOINT) {
    const startImage =
      optionalString(params.promptParams.image_url) ?? params.imageUrl;
    const endImage = optionalString(params.promptParams.end_image_url);
    const requestedAspectRatio = optionalString(
      params.promptParams.aspect_ratio,
    );
    const input = {
      duration: optionalNumber(params.promptParams.duration) ?? params.duration,
      enable_safety_checker:
        optionalBoolean(params.promptParams.enable_safety_checker) ?? true,
      prompt: optionalString(params.promptParams.prompt) ?? params.prompt,
      // Always sent: the reviewed rate is per resolution.
      resolution:
        optionalString(params.promptParams.resolution)?.toLowerCase() === '480p'
          ? '480p'
          : '1080p',
    };
    // The frames set the aspect ratio; the image endpoint has no such field.
    if (startImage || endImage)
      return {
        endpoint: KLING_V4_5_IMAGE_ENDPOINT,
        input: {
          ...input,
          ...(startImage ? { start_image_url: startImage } : {}),
          ...(endImage ? { end_image_url: endImage } : {}),
        },
      };
    return {
      endpoint,
      input: {
        ...input,
        aspect_ratio:
          ASPECT_RATIOS.KLING_4_5.find(
            (ratio) => ratio === requestedAspectRatio,
          ) ?? '16:9',
      },
    };
  }
  if (endpoint === MINIMAX_H3_MAX_TEXT_ENDPOINT) {
    const firstImage =
      optionalString(params.promptParams.image_url) ?? params.imageUrl;
    const endImage = optionalString(params.promptParams.end_image_url);
    const requestedAspectRatio = optionalString(
      params.promptParams.aspect_ratio,
    );
    const requestedResolution = optionalString(params.promptParams.resolution);
    const requestedExpansion = optionalString(
      params.promptParams.prompt_expansion_mode,
    );
    const input = {
      duration: optionalNumber(params.promptParams.duration) ?? params.duration,
      enable_safety_checker:
        optionalBoolean(params.promptParams.enable_safety_checker) ?? true,
      prompt: optionalString(params.promptParams.prompt) ?? params.prompt,
      prompt_expansion_mode: ['balanced', 'quality'].includes(
        requestedExpansion ?? '',
      )
        ? requestedExpansion
        : 'balanced',
      resolution: ['480P', '768P', '1080P'].includes(requestedResolution ?? '')
        ? requestedResolution
        : '768P',
      ...(optionalNumber(params.promptParams.seed) !== undefined
        ? { seed: optionalNumber(params.promptParams.seed) }
        : {}),
    };
    if (firstImage)
      return {
        endpoint: MINIMAX_H3_MAX_IMAGE_ENDPOINT,
        input: {
          ...input,
          image_url: firstImage,
          ...(endImage ? { end_image_url: endImage } : {}),
        },
      };
    return {
      endpoint,
      input: {
        ...input,
        aspect_ratio: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(
          requestedAspectRatio ?? '',
        )
          ? requestedAspectRatio
          : '16:9',
      },
    };
  }
  if (endpoint === HEYGEN_VIDEO_TEXT_ENDPOINT) {
    const firstImage =
      httpsUrls(params.promptParams.image)[0] ??
      httpsUrls(params.promptParams.image_url)[0] ??
      httpsUrls(params.imageUrl)[0];
    const extraImages = httpsUrls(params.promptParams.reference_images);
    const referenceImages = [
      ...new Set([...(firstImage ? [firstImage] : []), ...extraImages]),
    ];
    const referenceVideos = httpsUrls(params.promptParams.reference_video_urls);
    const requestedAspectRatio = optionalString(
      params.promptParams.aspect_ratio,
    );
    const requestedResolution = optionalString(
      params.promptParams.resolution,
    )?.toLowerCase();
    const seed = optionalNumber(params.promptParams.seed);
    const input: Record<string, unknown> = {
      duration: optionalNumber(params.promptParams.duration) ?? params.duration,
      // The compiled brief is the prompt; fal must not rewrite it.
      prompt_enhancement: 'disabled',
      prompt: optionalString(params.promptParams.prompt) ?? params.prompt,
      resolution: HEYGEN_VIDEO_RESOLUTIONS.includes(requestedResolution ?? '')
        ? requestedResolution
        : '768p',
      ...(seed !== undefined ? { seed } : {}),
    };
    // fal splits HeyGen Video by mode: one image is the first frame, anything
    // more (or any clip) is a reference request.
    if (referenceVideos.length > 0 || referenceImages.length > 1)
      return {
        endpoint: 'heygen/heygen-video/reference-to-video',
        input: {
          ...input,
          ...(requestedAspectRatio
            ? { aspect_ratio: requestedAspectRatio }
            : {}),
          ...(referenceImages.length > 0
            ? { reference_image_urls: referenceImages }
            : {}),
          reference_video_urls: referenceVideos,
        },
      };
    if (referenceImages.length === 1)
      return {
        endpoint: HEYGEN_VIDEO_IMAGE_ENDPOINT,
        input: { ...input, image_url: referenceImages[0] },
      };
    return {
      endpoint,
      input: {
        ...input,
        aspect_ratio: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(
          requestedAspectRatio ?? '',
        )
          ? requestedAspectRatio
          : '16:9',
      },
    };
  }
  if (endpoint === MUSE_VIDEO_2_TEXT_ENDPOINT) {
    const firstImage =
      httpsUrls(params.promptParams.image)[0] ??
      httpsUrls(params.promptParams.image_url)[0] ??
      httpsUrls(params.imageUrl)[0];
    const images = [
      ...new Set([
        ...(firstImage ? [firstImage] : []),
        ...httpsUrls(params.promptParams.reference_images),
        ...httpsUrls(params.promptParams.image_urls),
      ]),
    ];
    const baseVideo = httpsUrls(params.promptParams.base_video)[0];
    const singleVideo = httpsUrls(params.promptParams.video_url)[0];
    const videos = [
      ...new Set([
        ...(baseVideo ? [baseVideo] : []),
        ...(singleVideo ? [singleVideo] : []),
        ...httpsUrls(params.promptParams.video_urls),
        ...httpsUrls(params.promptParams.reference_video_urls),
      ]),
    ];
    const audioUrls = httpsUrls(params.promptParams.reference_audio_urls);
    const requestedAspectRatio = optionalString(
      params.promptParams.aspect_ratio,
    );
    const input = {
      aspect_ratio:
        ASPECT_RATIOS.MUSE_VIDEO_2.find(
          (ratio) => ratio === requestedAspectRatio,
        ) ?? closestVideoAspectRatio(params.width, params.height),
      duration: optionalNumber(params.promptParams.duration) ?? params.duration,
      prompt: optionalString(params.promptParams.prompt) ?? params.prompt,
      resolution: '720p',
    };
    // Native continuation picks up seamlessly from the final frame.
    if (params.promptParams.task === 'extension' && videos.length === 1)
      return {
        endpoint: MUSE_VIDEO_2_CONTINUE_ENDPOINT,
        input: {
          ...input,
          video_url: videos[0],
          ...(images.length > 0 ? { reference_image_urls: images } : {}),
        },
      };
    // Video-to-video edits transform one or more source clips via @Video1..N.
    if (baseVideo || videos.length > 0)
      return {
        endpoint: MUSE_VIDEO_2_V2V_ENDPOINT,
        input: {
          ...input,
          video_urls: videos,
          ...(images.length > 0 ? { reference_image_urls: images } : {}),
          ...(audioUrls.length > 0 ? { reference_audio_urls: audioUrls } : {}),
        },
      };
    // One image is the first frame; more are references.
    if (images.length > 1)
      return {
        endpoint: MUSE_VIDEO_2_REFERENCE_ENDPOINT,
        input: { ...input, reference_image_urls: images },
      };
    if (images.length === 1)
      return {
        endpoint: MUSE_VIDEO_2_IMAGE_ENDPOINT,
        input: { ...input, image_url: images[0] },
      };
    return { endpoint, input };
  }
  // fal splits video models by mode, and a text-to-video schema has no image
  // field, so the adapter would drop the reference frame without a word.
  if (
    endpoint.endsWith('/text-to-video') &&
    params.modelSchemaFamily === FalSchemaFamily.VIDEO_TEXT &&
    (params.imageUrl || optionalString(params.promptParams.image_url))
  )
    throw new BadRequestException({
      detail: `${endpoint} is text-to-video only; pick its image-to-video model for a reference image.`,
      title: 'Reference image not supported',
    });
  return {
    endpoint,
    input:
      params.modelSchemaFamily && params.modelInputSchema
        ? adaptFalVideoRequest(
            params.modelSchemaFamily as FalSchemaFamily,
            params.modelInputSchema as FalJsonSchema,
            {
              duration: params.duration,
              imageUrl: params.imageUrl,
              prompt: params.prompt,
              promptParams: params.promptParams,
            },
          )
        : {
            prompt: params.prompt,
            ...(params.duration && { duration: params.duration }),
            ...(params.imageUrl && { image_url: params.imageUrl }),
          },
  };
}

@Traced()
@Injectable()
export class FalVideoGenerationProviderAdapter
  implements VideoGenerationProviderAdapter
{
  readonly provider = 'fal' as const;
  constructor(private readonly falService: FalService) {}
  supports(model: string, provider?: ModelProvider | string): boolean {
    return isFalDestination(model, provider);
  }
  async generate(
    params: DispatchVideoGenerationParams,
  ): Promise<VideoGenerationProviderResult> {
    const dispatch =
      params.preparedFalDispatch ?? prepareFalVideoDispatch(params);
    const externalId = await this.falService.submitQueuedMedia(
      dispatch.endpoint,
      dispatch.input,
      params.apiKeyOverride,
      params.onProviderSubmissionStarted,
    );
    return { completion: 'polling', externalId, provider: this.provider };
  }
}
