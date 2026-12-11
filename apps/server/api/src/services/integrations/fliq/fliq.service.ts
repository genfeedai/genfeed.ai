import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';

const FLIQ_API_URL = 'https://api.letsfliq.com/api/v3';
const REQUEST_TIMEOUT_MS = 30_000;
const IMAGE_TIMEOUT_MS = 120_000;
const JOB_TIMEOUT_MS = 600_000;
const POLL_INTERVAL_MS = 3_000;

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

/**
 * Fliq video API (`/contents/generations/tasks`), read from letsfliq.com/docs
 * on 2026-12-07. Fliq resells ByteDance's Seedance behind the official
 * request fields. Result links expire after 24 hours; the caller downloads the
 * output right away, as it does for every remote-output provider.
 */
@Traced()
@Injectable()
export class FliqService {
  constructor(
    private readonly config: ConfigService,
    private readonly polling: PollUntilService,
  ) {}

  async generateVideo(
    model: string,
    input: Record<string, unknown>,
    onStarted?: () => void | Promise<void>,
    signal?: AbortSignal,
  ): Promise<string> {
    const apiKey = this.config.get<string>('FLIQ_API_KEY');
    if (!apiKey)
      throw new ServiceUnavailableException('Fliq is not configured');
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    };
    const timeout = () =>
      AbortSignal.any([
        AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        ...(signal ? [signal] : []),
      ]);
    await onStarted?.();
    const submitted = await fetch(
      `${FLIQ_API_URL}/contents/generations/tasks`,
      {
        body: JSON.stringify(this.createBody(model, input)),
        headers,
        method: 'POST',
        signal: timeout(),
      },
    );
    if (!submitted.ok)
      throw new ServiceUnavailableException(
        `Fliq submission returned ${submitted.status}`,
      );
    const created = createdTask.parse(await submitted.json());
    const taskId = created.id ?? created.task_id ?? '';
    const result = await this.polling.poll(
      async () => {
        const response = await fetch(
          `${FLIQ_API_URL}/contents/generations/tasks/${encodeURIComponent(taskId)}`,
          { headers, signal: timeout() },
        );
        if (!response.ok)
          throw new ServiceUnavailableException(
            `Fliq polling returned ${response.status}`,
          );
        const task = taskStatus.parse(await response.json());
        if (
          task.status === 'failed' ||
          task.status === 'cancelled' ||
          task.status === 'expired'
        )
          throw new ServiceUnavailableException(
            `Fliq generation ${task.status}`,
          );
        return task;
      },
      (task) => task.status === 'succeeded',
      { intervalMs: POLL_INTERVAL_MS, signal, timeoutMs: JOB_TIMEOUT_MS },
    );
    const output = result.value.content?.video_url;
    if (!output || new URL(output).protocol !== 'https:')
      throw new ServiceUnavailableException(
        'Fliq returned an invalid output URL',
      );
    return output;
  }

  /**
   * Fliq image API (`/images/generations`), read from
   * letsfliq.com/models/seedream-5.5/api on 2026-12-07. The call answers once
   * the image exists, with a link that expires after 24 hours.
   */
  async generateImage(
    model: string,
    input: Record<string, unknown>,
    onStarted?: () => void | Promise<void>,
    signal?: AbortSignal,
  ): Promise<string> {
    const apiKey = this.config.get<string>('FLIQ_API_KEY');
    if (!apiKey)
      throw new ServiceUnavailableException('Fliq is not configured');
    await onStarted?.();
    const response = await fetch(`${FLIQ_API_URL}/images/generations`, {
      body: JSON.stringify({ model, ...input }),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      method: 'POST',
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

  private createBody(
    model: string,
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const { prompt, ...settings } = input;
    return {
      content: [{ text: prompt, type: 'text' }],
      model,
      ...settings,
    };
  }
}
