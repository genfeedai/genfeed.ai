import { createHmac, timingSafeEqual } from 'node:crypto';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { ByokService } from '@api/services/byok/byok.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import {
  encodeFalRequestRef,
  parseFalRequestRef,
} from '@api/services/integrations/fal/services/fal-request-ref';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import type { FalTransform } from '@genfeedai/actions';
import { ByokProvider } from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { applyMargin } from '@genfeedai/pricing';
import { ConfigService } from '@libs/config/config.service';
import { buildMediaUrl } from '@libs/media/media-url.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  releaseAgentToolCredits,
  reserveAgentToolCredits,
  settleAgentToolCredits,
} from '../utils/agent-tool-credit-hold.util';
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
function success(
  data: Record<string, unknown>,
  hosted: boolean,
  creditsUsed = 0,
): AgentToolResult {
  return {
    success: true,
    creditsUsed,
    isBillingDelegated: true,
    data: {
      ...data,
      billingMode: hosted ? 'credits' : 'byok',
      provider: 'fal',
    },
  };
}

@Traced()
@Injectable()
export class AgentFalTransformService {
  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly prisma: PrismaService,
    private readonly byok: ByokService,
    private readonly fal: FalService,
    private readonly config: ConfigService,
    private readonly credits: CreditsUtilsService,
    private readonly files: FilesClientService,
  ) {}

  async run(
    operation: FalTransform,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const { organizationId, brandId, userId } = ctx;
    if (!brandId || !organizationId || !userId)
      return fail('Select a brand before transforming media.');
    // A credit ceiling selects hosted billing explicitly. Never switch payers
    // because a key was disconnected or added between submission and polling.
    const hosted =
      operation === 'transform_status'
        ? typeof params.jobId === 'string' && params.jobId.startsWith('fal1c.')
        : params.maximumCredits !== undefined;
    const key = hosted
      ? undefined
      : await this.byok.lookupApiKeyWithIdentity(
          organizationId,
          ByokProvider.FAL,
        );
    if (!hosted && !key?.apiKey)
      return fail(
        'No connected fal key. Set maximumCredits to 0 for a free Genfeed credit estimate.',
      );
    if (hosted && !this.fal.isConfigured())
      return fail('Hosted fal transforms are unavailable.');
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
            key?.credentialId ?? 'hosted',
            payload,
          ]),
        )
        .digest('base64url');
    if (operation === 'transform_status') {
      return this.poll(params.jobId, brandId, key?.apiKey, signature);
    }
    return this.submit(
      operation,
      params,
      { organizationId, brandId, userId },
      key?.apiKey,
      signature,
    );
  }

  private async poll(
    jobId: unknown,
    brandId: string,
    apiKey: string | undefined,
    signature: (payload: string) => string,
  ): Promise<AgentToolResult> {
    if (typeof jobId !== 'string' || jobId.length > 512)
      return fail('Invalid transform job.');
    const [prefix, brand, op, requestId, mac, ...extra] = jobId.split('.');
    const parsed = z
      .enum(['segment_image', 'segment_video', 'video_sfx'])
      .safeParse(op);
    if (
      prefix !== (apiKey ? 'fal1' : 'fal1c') ||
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
      return success(
        {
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
        },
        !apiKey,
      );
    } catch {
      return fail(
        'Could not read the fal job. Retry check_job with the same jobId.',
      );
    }
  }

  private async prepareInput(
    operation: keyof typeof models,
    params: Record<string, unknown>,
    { organizationId, brandId }: { organizationId: string; brandId: string },
  ): Promise<
    AgentToolResult | { input: Record<string, unknown>; sourceUrl: string }
  > {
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
    return { input, sourceUrl };
  }

  private async submit(
    operation: keyof typeof models,
    params: Record<string, unknown>,
    {
      organizationId,
      brandId,
      userId,
    }: { organizationId: string; brandId: string; userId: string },
    apiKey: string | undefined,
    signature: (payload: string) => string,
  ): Promise<AgentToolResult> {
    const prepared = await this.prepareInput(operation, params, {
      organizationId,
      brandId,
    });
    if (!('input' in prepared)) return prepared;
    const { input, sourceUrl } = prepared;
    const { endpoint, kind } = models[operation];
    await this.generationKinds.assertGenerationKindAllowed(
      organizationId,
      operation === 'segment_image' ? 'image' : 'video',
    );
    const billing = {
      credits: this.credits,
      organizationId,
      actorUserId: userId,
      toolName: operation,
    };
    let hold: Awaited<ReturnType<typeof reserveAgentToolCredits>> = null;
    if (!apiKey) {
      const ceiling = z.int().nonnegative().safeParse(params.maximumCredits);
      if (!ceiling.success)
        return fail('maximumCredits must be a nonnegative integer.');
      const probe =
        operation === 'segment_video'
          ? await this.files
              .probeMediaFromUrl(sourceUrl, 'video')
              .catch(() => null)
          : null;
      const cost = falTransformCost(operation, probe, input.duration);
      if (cost === null)
        return fail('Tracking needs a measured video duration and frame rate.');
      const amount = applyMargin(cost);
      if (ceiling.data < amount) {
        return {
          success: ceiling.data === 0,
          creditsUsed: 0,
          data: { billingMode: 'credits', credits: amount, status: 'QUOTE' },
          ...(ceiling.data
            ? { error: 'Transform exceeds maximumCredits.' }
            : {}),
        };
      }
      hold = await reserveAgentToolCredits({
        ...billing,
        amount,
        brandId,
        scopeId: brandId,
      });
      if (!hold) return fail('Insufficient Genfeed credits.');
    }
    const release = async () => {
      if (hold) await releaseAgentToolCredits({ ...billing, hold });
    };
    let ref: ReturnType<typeof parseFalRequestRef>;
    try {
      ref = parseFalRequestRef(
        await this.fal.submitQueuedMedia(endpoint, input, apiKey),
      );
    } catch (error: unknown) {
      await release();
      if (error instanceof FalOutOfCreditError) return fail(error.message);
      return fail(
        'Submission unconfirmed. Check fal before resubmitting to avoid a second charge.',
      );
    }
    if (!ref || ref.endpoint !== endpoint || !REQUEST_ID.test(ref.requestId)) {
      await release();
      return fail(
        'Invalid fal receipt. Check the provider before resubmitting.',
      );
    }
    const payload = [
      apiKey ? 'fal1' : 'fal1c',
      brandId,
      operation,
      ref.requestId,
    ].join('.');
    const jobId = `${payload}.${signature(payload)}`;
    const result = {
      jobId,
      status: 'PROCESSING',
      kind,
      next: 'Poll check_job action job with jobId. Download the temporary provider URL when complete.',
    };
    if (hold) {
      try {
        await settleAgentToolCredits({ ...billing, hold });
      } catch {
        return success(
          {
            ...result,
            billingStatus: 'unconfirmed',
            reservationId: hold.reservationId,
          },
          true,
        );
      }
    }
    return success(result, !apiKey, hold?.amount);
  }
}

// fal charges per image, per started block of 16 frames, or per generated
// second for the single Mirelo sample. Never take video length from the caller.
function falTransformCost(
  operation: keyof typeof models,
  probe: { durationSeconds?: number | null; frameRate?: number | null } | null,
  duration: unknown,
): number | null {
  if (operation === 'segment_image') return 0.005;
  if (operation === 'video_sfx')
    return typeof duration === 'number' ? duration * 0.015 : null;
  if (
    !probe?.frameRate ||
    !probe.durationSeconds ||
    probe.frameRate <= 0 ||
    probe.durationSeconds <= 0
  )
    return null;
  const blocks = Math.ceil((probe.durationSeconds * probe.frameRate) / 16);
  return Number.isSafeInteger(blocks) && blocks > 0 ? blocks * 0.005 : null;
}
