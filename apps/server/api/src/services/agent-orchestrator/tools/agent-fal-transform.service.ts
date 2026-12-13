import { createHmac, timingSafeEqual } from 'node:crypto';
import { ByokService } from '@api/services/byok/byok.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import {
  encodeFalRequestRef,
  parseFalRequestRef,
} from '@api/services/integrations/fal/services/fal-request-ref';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { FalTransform } from '@genfeedai/actions';
import { ByokProvider } from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { buildMediaUrl } from '@libs/media/media-url.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { ToolExecutionContext } from './agent-tool-executor.service';

const REQUEST_ID = /^[a-zA-Z0-9_-]+$/;
const models = {
  segment_image: { endpoint: 'fal-ai/sam-3/image', kind: 'image' },
  segment_video: { endpoint: 'fal-ai/sam-3/video', kind: 'video' },
  video_sfx: { endpoint: 'mirelo-ai/sfx2.0/video-to-audio', kind: 'audio' },
} as const;
const pixel = z.int().min(0).max(65535);
const objectId = z.int().nonnegative().optional();
const point = z.strictObject({
  x: pixel,
  y: pixel,
  label: z.union([z.literal(0), z.literal(1)]).default(1),
  objectId,
});
const box = z
  .strictObject({
    xMin: pixel,
    yMin: pixel,
    xMax: pixel,
    yMax: pixel,
    objectId,
  })
  .refine((b) => b.xMin < b.xMax && b.yMin < b.yMax);
const selection = z
  .object({
    prompt: z.string().trim().max(2000).default(''),
    pointPrompts: z.array(point).max(32).default([]),
    boxPrompts: z.array(box).max(32).default([]),
    applyMask: z.boolean().default(true),
  })
  .refine((s) => s.prompt || s.pointPrompts.length || s.boxPrompts.length);
const sound = z.object({
  prompt: z.string().trim().max(2000).optional(),
  soundDuration: z.number().min(1).max(600).default(10),
});
function fail(error: string): AgentToolResult {
  return { success: false, creditsUsed: 0, error };
}
function success(data: Record<string, unknown>): AgentToolResult {
  return {
    success: true,
    creditsUsed: 0,
    data: { ...data, billingMode: 'byok', provider: 'fal' },
  };
}

@Traced()
@Injectable()
export class AgentFalTransformService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly byok: ByokService,
    private readonly fal: FalService,
    private readonly config: ConfigService,
  ) {}

  async run(
    operation: FalTransform,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const { organizationId, brandId, userId } = ctx;
    if (!brandId || !organizationId || !userId)
      return fail('Select a brand before transforming media.');
    const key = await this.byok.lookupApiKeyWithIdentity(
      organizationId,
      ByokProvider.FAL,
    );
    if (!key?.apiKey)
      return fail(
        'Connect an entitled fal API key. These transforms are billed directly by fal.',
      );
    // Bind the queue receipt to the initiating actor, brand and exact credential version.
    const secret = this.config.tokenEncryptionKey;
    const signature = (payload: string) =>
      createHmac('sha256', secret)
        .update(
          JSON.stringify([
            'fal-transform-v1',
            organizationId,
            userId,
            brandId,
            key.credentialId,
            payload,
          ]),
        )
        .digest('base64url');
    if (operation === 'transform_status') {
      return this.poll(params.jobId, brandId, key.apiKey, signature);
    }
    return this.submit(
      operation,
      params,
      { organizationId, brandId },
      key.apiKey,
      signature,
    );
  }

  private async poll(
    jobId: unknown,
    brandId: string,
    apiKey: string,
    signature: (payload: string) => string,
  ): Promise<AgentToolResult> {
    if (typeof jobId !== 'string' || jobId.length > 512)
      return fail('Invalid transform job.');
    const [prefix, brand, op, requestId, mac, ...extra] = jobId.split('.');
    const parsed = z
      .enum(['segment_image', 'segment_video', 'video_sfx'])
      .safeParse(op);
    if (
      prefix !== 'fal1' ||
      brand !== brandId ||
      !parsed.success ||
      !requestId ||
      !mac ||
      extra.length
    )
      return fail('Invalid transform job.');
    const expected = Buffer.from(
      signature([prefix, brand, op, requestId].join('.')),
    );
    if (
      expected.length !== Buffer.byteLength(mac) ||
      !timingSafeEqual(expected, Buffer.from(mac))
    )
      return fail('Transform job unavailable.');
    const { endpoint, kind } = models[parsed.data];
    try {
      const result = await this.fal.readQueuedMedia(
        encodeFalRequestRef({ endpoint, requestId }),
        apiKey,
        kind,
      );
      return success({
        id: jobId,
        jobId,
        kind,
        status:
          result.state === 'completed'
            ? 'COMPLETED'
            : result.state === 'failed'
              ? 'FAILED'
              : 'PROCESSING',
        ...(result.state === 'completed' ? { url: result.asset.url } : {}),
      });
    } catch {
      return fail(
        'Could not read the fal job. Retry check_job with the same jobId.',
      );
    }
  }

  private async submit(
    operation: keyof typeof models,
    params: Record<string, unknown>,
    { organizationId, brandId }: { organizationId: string; brandId: string },
    apiKey: string,
    signature: (payload: string) => string,
  ): Promise<AgentToolResult> {
    const image = operation === 'segment_image';
    const id = image ? params.imageId : params.videoId;
    if (typeof id !== 'string' || !id.trim())
      return fail(image ? 'imageId is required' : 'videoId is required');
    const source = await this.prisma.ingredient.findFirst({
      where: {
        id,
        brandId,
        organizationId,
        isDeleted: false,
        status: { in: ['GENERATED', 'UPLOADED', 'VALIDATED'] },
        category: {
          in: image ? ['IMAGE', 'IMAGE_EDIT'] : ['VIDEO', 'VIDEO_EDIT'],
        },
      },
      include: { metadata: true },
    });
    const sourceUrl = source?.s3Key
      ? buildMediaUrl(source.s3Key, this.config.mediaUrlConfig)
      : null;
    if (!source || !sourceUrl?.startsWith('https://'))
      return fail('A stored, ready Library source in this brand is required.');
    let input: Record<string, unknown>;
    if (operation === 'video_sfx') {
      const parsed = sound.safeParse(params);
      if (!parsed.success)
        return fail('Give a soundDuration between 1 and 600 seconds.');
      input = {
        video_url: sourceUrl,
        text_prompt: parsed.data.prompt,
        duration: parsed.data.soundDuration,
        num_samples: 1,
        preserve_speech: false,
        upload_audio_format: 'wav',
      };
    } else {
      const parsed = selection.safeParse(params);
      if (!parsed.success)
        return fail(
          'Give a subject prompt, valid pixel points or ordered boxes.',
        );
      const { prompt, applyMask, pointPrompts, boxPrompts } = parsed.data;
      const { width, height } = source.metadata ?? {};
      if (
        (pointPrompts.length || boxPrompts.length) &&
        (!width ||
          !height ||
          pointPrompts.some((p) => p.x >= width || p.y >= height) ||
          boxPrompts.some((b) => b.xMax > width || b.yMax > height))
      )
        return fail(
          'Selection requires known source dimensions and coordinates within them.',
        );
      input = {
        ...(image
          ? { image_url: sourceUrl, output_format: 'png' }
          : {
              video_url: sourceUrl,
              video_output_type: applyMask ? 'VP9 (.webm)' : 'X264 (.mp4)',
            }),
        prompt,
        apply_mask: applyMask,
        point_prompts: pointPrompts.map(({ x, y, label, objectId }) => ({
          x,
          y,
          label,
          object_id: objectId,
        })),
        box_prompts: boxPrompts.map(({ xMin, yMin, xMax, yMax, objectId }) => ({
          x_min: xMin,
          y_min: yMin,
          x_max: xMax,
          y_max: yMax,
          object_id: objectId,
        })),
      };
    }
    const { endpoint, kind } = models[operation];
    try {
      const ref = parseFalRequestRef(
        await this.fal.submitQueuedMedia(endpoint, input, apiKey),
      );
      if (!ref || !REQUEST_ID.test(ref.requestId))
        return fail(
          'Invalid fal receipt. Check the provider before resubmitting.',
        );
      const payload = ['fal1', brandId, operation, ref.requestId].join('.');
      const jobId = `${payload}.${signature(payload)}`;
      return success({
        jobId,
        status: 'PROCESSING',
        kind,
        next: 'Poll check_job action job with jobId. Download the temporary provider URL when complete.',
      });
    } catch {
      return fail(
        'Submission unconfirmed. Check fal before resubmitting to avoid a second charge.',
      );
    }
  }
}
