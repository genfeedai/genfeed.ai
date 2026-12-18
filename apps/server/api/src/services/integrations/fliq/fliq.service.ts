import { FLIQ_API_URL } from '@api/services/integrations/fliq/fliq-key-validation';
import type { VideoProviderRequestState } from '@genfeedai/contracts/queue';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';

const REQUEST_TIMEOUT_MS = 30_000;
const IMAGE_TIMEOUT_MS = 120_000;

const HTTPS_PROTOCOL = /^https$/;

/** Create answers with the task id (`id`, as the official Seedance API does). */
const createdTask = z
  .object({
    id: z.string().min(1).optional(),
    task_id: z.string().min(1).optional(),
  })
  .refine((task) => task.id ?? task.task_id, 'Fliq returned no task id');

const taskStatus = z.object({
  content: z.object({ video_url: z.string().optional() }).nullish(),
  id: z.string().optional(),
  status: z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'expired',
  ]),
});

/** Images return in the response, so there is no task to poll. */
const imageResult = z.object({
  data: z.array(z.object({ url: z.string().optional() })).min(1),
});

/** Fliq refused the submission, so no task exists and nothing is billed. */
export class FliqSubmissionRejectedError extends ServiceUnavailableException {}

/**
 * Fliq video API (`/contents/generations/tasks`), read from letsfliq.com/docs
 * on 2026-12-07. Fliq resells ByteDance's Seedance behind the official
 * request fields. Result links expire after 24 hours; the caller downloads the
 * output right away, as it does for every remote-output provider.
 */
@Traced()
@Injectable()
export class FliqService {
  constructor(private readonly config: ConfigService) {}

  async submitVideo(
    model: string,
    input: Record<string, unknown>,
    onStarted?: () => unknown,
    apiKeyOverride?: string,
  ): Promise<string> {
    const apiKey = apiKeyOverride ?? this.config.get<string>('FLIQ_API_KEY');
    if (!apiKey)
      throw new ServiceUnavailableException('Fliq is not configured');
    await onStarted?.();
    const response = await fetch(`${FLIQ_API_URL}/contents/generations/tasks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildFliqVideoBody(model, input)),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: 'error',
    });
    if (!response.ok) {
      const message = `Fliq submission returned ${response.status}`;
      if ([400, 401, 403, 404, 422, 429].includes(response.status))
        throw new FliqSubmissionRejectedError(message);
      throw new ServiceUnavailableException(message);
    }
    const task = createdTask.parse(await response.json());
    return task.id ?? task.task_id ?? '';
  }

  async readVideoRequest(
    id: string,
    apiKeyOverride?: string,
  ): Promise<VideoProviderRequestState> {
    const apiKey = apiKeyOverride ?? this.config.get<string>('FLIQ_API_KEY');
    if (!apiKey)
      throw new ServiceUnavailableException('Fliq is not configured');
    const response = await fetch(
      `${FLIQ_API_URL}/contents/generations/tasks/${encodeURIComponent(id)}`,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'error',
      },
    );
    if (!response.ok)
      throw new ServiceUnavailableException(
        `Fliq polling returned ${response.status}`,
      );
    const task = taskStatus.parse(await response.json());
    if (task.id && task.id !== id)
      throw new Error('Fliq returned a different task');
    if (['failed', 'cancelled', 'expired'].includes(task.status))
      return { state: 'failed', reason: `Fliq generation ${task.status}` };
    if (task.status !== 'succeeded') return { state: 'pending' };
    const videoUrl = z
      .url({ protocol: HTTPS_PROTOCOL })
      .parse(task.content?.video_url);
    return { state: 'completed', videoUrl };
  }

  /**
   * Fliq image API (`/images/generations`), read from
   * letsfliq.com/models/seedream-5.5/api on 2026-12-07. The call answers once
   * the image exists, with a link that expires after 24 hours.
   */
  async generateImage(
    model: string,
    input: Record<string, unknown>,
    onStarted?: () => unknown,
    signal?: AbortSignal,
    apiKeyOverride?: string,
  ): Promise<string> {
    const apiKey = apiKeyOverride ?? this.config.get<string>('FLIQ_API_KEY');
    if (!apiKey)
      throw new ServiceUnavailableException('Fliq is not configured');
    await onStarted?.();
    const response = await fetch(`${FLIQ_API_URL}/images/generations`, {
      body: JSON.stringify({ model, ...input, response_format: 'url' }),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([
        AbortSignal.timeout(IMAGE_TIMEOUT_MS),
        ...(signal ? [signal] : []),
      ]),
    });
    if (!response.ok)
      throw new ServiceUnavailableException(
        `Fliq image generation returned ${response.status}`,
      );
    const output = imageResult.parse(await response.json()).data[0]?.url;
    if (!output || new URL(output).protocol !== 'https:')
      throw new ServiceUnavailableException(
        'Fliq returned an invalid output URL',
      );
    return output;
  }
}

export function buildFliqVideoBody(
  model: string,
  input: Record<string, unknown>,
) {
  const {
    prompt,
    image,
    last_frame,
    reference_images,
    reference_audios,
    ...settings
  } = input;
  const content: Record<string, unknown>[] = [{ text: prompt, type: 'text' }];
  const addImage = (url: unknown, role: string) =>
    content.push({ type: 'image_url', image_url: { url }, role });
  if (image) addImage(image, 'first_frame');
  if (last_frame) addImage(last_frame, 'last_frame');
  if (Array.isArray(reference_images))
    for (const url of reference_images) addImage(url, 'reference_image');
  if (Array.isArray(reference_audios))
    for (const url of reference_audios)
      content.push({
        type: 'audio_url',
        audio_url: { url },
        role: 'reference_audio',
      });
  return { ...settings, model, content };
}
