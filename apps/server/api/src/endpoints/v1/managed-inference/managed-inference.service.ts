import { randomUUID } from 'node:crypto';
import type {
  WorkCharge,
  WorkChargeReceipt,
} from '@api/collections/credits/interfaces/work-charge.interface';
import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import { waitForReplicatePrediction } from '@api/collections/images/services/providers/replicate-prediction-waiter.util';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import {
  ManagedInferenceOperation,
  ManagedInferenceProvider,
  type ManagedInferenceRequestDto,
  type ManagedInferenceVideoInput,
} from '@api/endpoints/v1/managed-inference/dto/managed-inference-request.dto';
import type {
  ManagedInferenceAuthenticatedRequest,
  ManagedInferenceResponse,
} from '@api/endpoints/v1/managed-inference/interfaces/managed-inference.interfaces';
import { managedInferenceQuoteInput } from '@api/endpoints/v1/managed-inference/managed-inference-quote-input.util';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { LeonardoAIService } from '@api/services/integrations/leonardoai/services/leonardoai.service';
import { ManagedInferenceRuntimeService } from '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { usesMeteredCredits } from '@genfeedai/config';
import { ActivitySource } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

/** A video on the organization's own dedicated machine has no model price. */
const DEDICATED_VIDEO_CREDITS = 1;
const MANAGED_IMAGE_TIMEOUT_MS = 180_000;
const MANAGED_VIDEO_POLL_INTERVAL_MS = 10_000;
const MANAGED_VIDEO_TIMEOUT_MS = 600_000;
const MANAGED_INFERENCE_WORKLOAD_TYPE = 'managed-inference';

@Traced()
@Injectable()
export class ManagedInferenceService {
  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly falService: FalService,
    private readonly managedInferenceRuntimeService: ManagedInferenceRuntimeService,
    private readonly leonardoAIService: LeonardoAIService,
    private readonly replicateService: ReplicateService,
    private readonly pollUntilService: PollUntilService,
    private readonly modelCreditQuoteService: ModelCreditQuoteService,
    private readonly workChargeService: WorkChargeService,
  ) {}

  async execute(
    dto: ManagedInferenceRequestDto,
    request: ManagedInferenceAuthenticatedRequest,
  ): Promise<ManagedInferenceResponse> {
    const organizationId = request.user?.organizationId;
    const userId = request.user?.userId ?? request.user?.id;

    if (!organizationId || !userId) {
      throw new UnauthorizedException('Managed inference API key is invalid');
    }

    if (dto.model.startsWith('crun/'))
      throw new BadRequestException({
        code: 'CRUN_BILLING_UNSUPPORTED',
        detail: 'Crun is unavailable through managed inference',
      });
    await this.assertOperationSupported(dto, organizationId);

    await this.generationKinds.assertGenerationKindAllowed(
      organizationId,
      dto.operation === ManagedInferenceOperation.VIDEO ? 'video' : 'image',
    );

    const credits = await this.quote(dto, organizationId);
    const run = () => this.executeProvider(dto, organizationId);
    // The response reports what was taken, never a charge that did not happen.
    const { chargedCredits, result: output } =
      credits === 0
        ? { chargedCredits: 0, result: await run() }
        : await this.charge(
            {
              brandId: request.user?.brandId,
              credits,
              description: `Managed inference ${dto.operation} ${dto.provider}:${dto.model}`,
              organizationId,
              source: this.getActivitySource(dto),
              userId,
              workloadId: randomUUID(),
              workloadType: MANAGED_INFERENCE_WORKLOAD_TYPE,
            },
            run,
          );

    return {
      creditsDebited: chargedCredits,
      model: dto.model,
      operation: dto.operation,
      output,
      provider: dto.provider,
    };
  }

  /** The model's price. A model without one is refused before it runs. */
  private async quote(
    dto: ManagedInferenceRequestDto,
    organizationId: string,
  ): Promise<number> {
    if (!usesMeteredCredits()) return 0;
    if (dto.provider === ManagedInferenceProvider.GENFEEDAI)
      return DEDICATED_VIDEO_CREDITS;

    const { credits } = await this.modelCreditQuoteService.quoteDispatchedModel(
      dto.provider,
      // Leonardo always runs its own default model, whatever the caller names.
      dto.provider === ManagedInferenceProvider.LEONARDO
        ? MODEL_KEYS.LEONARDOAI
        : dto.model,
      managedInferenceQuoteInput(dto, organizationId),
    );
    return credits;
  }

  private async charge(
    charge: WorkCharge,
    work: () => Promise<unknown>,
  ): Promise<WorkChargeReceipt<unknown>> {
    try {
      return await this.workChargeService.runCharged(charge, work);
    } catch (error: unknown) {
      if (!(error instanceof InsufficientCreditsException)) throw error;
      throw new HttpException(
        {
          detail: `Available managed inference credits are below the required ${charge.credits} credits.`,
          title: 'Insufficient managed inference credits',
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
  }

  private async executeProvider(
    dto: ManagedInferenceRequestDto,
    organizationId: string,
  ): Promise<unknown> {
    if (dto.operation === ManagedInferenceOperation.VIDEO) {
      return await this.executeVideoProvider(dto, organizationId);
    }

    return await this.executeImageProvider(dto);
  }

  private async executeImageProvider(
    dto: ManagedInferenceRequestDto,
  ): Promise<unknown> {
    if (dto.provider === ManagedInferenceProvider.FAL) {
      return await this.falService.generateImage(dto.model, dto.input);
    }

    if (dto.provider === ManagedInferenceProvider.LEONARDO) {
      const prompt =
        typeof dto.input.prompt === 'string' ? dto.input.prompt : '';

      if (!prompt) {
        throw new BadRequestException(
          'Leonardo managed inference requires a prompt',
        );
      }

      const generationId = await this.leonardoAIService.generateImage(prompt, {
        height: this.getNumber(dto.input.height) ?? 1024,
        style: this.getString(dto.input.style) ?? 'photorealistic',
        width: this.getNumber(dto.input.width) ?? 1024,
      });
      if (!generationId) {
        throw new Error('Leonardo did not accept the image request');
      }
      return { url: await this.leonardoAIService.waitForImage(generationId) };
    }

    if (dto.provider === ManagedInferenceProvider.REPLICATE) {
      return await this.runReplicate(dto, MANAGED_IMAGE_TIMEOUT_MS);
    }

    throw new BadRequestException(
      `Unsupported managed inference provider: ${dto.provider}`,
    );
  }

  /** Runs a Replicate model and waits for the files it made. */
  private async runReplicate(
    dto: ManagedInferenceRequestDto,
    timeoutMs: number,
  ): Promise<{ url: string; urls: string[] }> {
    const predictionId = await this.replicateService.runModel(
      dto.model,
      dto.input,
      undefined,
      undefined,
      undefined,
      false,
    );
    const urls = await waitForReplicatePrediction(this.replicateService, {
      predictionId,
      timeoutMs,
    });
    return { url: urls[0], urls };
  }

  private async executeVideoProvider(
    dto: ManagedInferenceRequestDto,
    organizationId: string,
  ): Promise<unknown> {
    if (dto.provider === ManagedInferenceProvider.FAL) {
      return await this.falService.generateVideo(dto.model, dto.input);
    }

    if (dto.provider === ManagedInferenceProvider.REPLICATE) {
      return await this.runReplicate(dto, MANAGED_VIDEO_TIMEOUT_MS);
    }

    if (dto.provider === ManagedInferenceProvider.GENFEEDAI) {
      return await this.executeGenfeedVideo(dto, organizationId);
    }

    throw new BadRequestException(
      `Unsupported managed inference video provider: ${dto.provider}`,
    );
  }

  private async executeGenfeedVideo(
    dto: ManagedInferenceRequestDto,
    organizationId: string,
  ): Promise<unknown> {
    const input = this.validateVideoInput(dto.input);
    const imageUrl = this.getString(input.imageUrl ?? input.image_url);

    if (!imageUrl) {
      throw new BadRequestException(
        'GenfeedAI managed video inference requires imageUrl',
      );
    }

    const job =
      await this.managedInferenceRuntimeService.generateManagedVideoForOrg({
        fps: this.getNumber(input.fps),
        height: this.getNumber(input.height),
        imageUrl,
        negativePrompt: this.getString(
          input.negativePrompt ?? input.negative_prompt,
        ),
        organizationId,
        prompt: input.prompt,
        seed: this.getNumber(input.seed),
        width: this.getNumber(input.width),
      });

    if (!job) {
      throw new BadRequestException(
        'GenfeedAI managed video provider is not available',
      );
    }

    return await this.waitForManagedVideo(organizationId, job.jobId);
  }

  private getNumber(value: unknown): number | undefined {
    return typeof value === 'number' ? value : undefined;
  }

  private getString(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
  }

  private async waitForManagedVideo(
    organizationId: string,
    jobId: string,
  ): Promise<{ jobId: string; url: string }> {
    // Poll the runtime job until it reaches a terminal state. Failure is raised
    // from the predicate so it surfaces as a BadRequest rather than a timeout.
    try {
      const { value: status } = await this.pollUntilService.poll(
        () =>
          this.managedInferenceRuntimeService.pollManagedJobForOrg(
            organizationId,
            'videos',
            jobId,
          ),
        (jobStatus) => {
          const state = this.getString(jobStatus?.status);
          if (state === 'failed' || state === 'error') {
            throw new BadRequestException(
              `GenfeedAI managed video job ${jobId} failed`,
            );
          }
          return state === 'completed' || state === 'succeeded';
        },
        {
          intervalMs: MANAGED_VIDEO_POLL_INTERVAL_MS,
          timeoutMs: MANAGED_VIDEO_TIMEOUT_MS,
        },
      );

      const url = this.extractVideoUrl(status);
      if (!url) {
        throw new BadRequestException(
          `GenfeedAI managed video job ${jobId} completed without a video URL`,
        );
      }

      return { jobId, url };
    } catch (error: unknown) {
      if (error instanceof PollTimeoutException) {
        throw new BadRequestException(
          `GenfeedAI managed video job ${jobId} timed out`,
        );
      }
      throw error;
    }
  }

  private extractVideoUrl(
    status: Record<string, unknown> | null,
  ): string | undefined {
    if (!status) {
      return undefined;
    }

    const directUrl =
      status.url ?? status.video_url ?? status.output_url ?? status.outputUrl;
    if (typeof directUrl === 'string') {
      return directUrl;
    }

    const output = status.output;
    if (output && typeof output === 'object' && !Array.isArray(output)) {
      return this.extractVideoUrl(output as Record<string, unknown>);
    }

    return undefined;
  }

  private validateVideoInput(
    input: Record<string, unknown>,
  ): ManagedInferenceVideoInput {
    const prompt = this.getString(input.prompt);
    if (!prompt) {
      throw new BadRequestException(
        'Managed video inference requires a prompt',
      );
    }

    return { ...input, prompt } as ManagedInferenceVideoInput;
  }

  private async assertOperationSupported(
    dto: ManagedInferenceRequestDto,
    organizationId: string,
  ): Promise<void> {
    if (dto.operation === ManagedInferenceOperation.IMAGE) {
      if (dto.provider === ManagedInferenceProvider.GENFEEDAI) {
        throw new BadRequestException(
          'GenfeedAI managed image inference is not supported yet',
        );
      }
      return;
    }

    if (dto.operation === ManagedInferenceOperation.VIDEO) {
      this.validateVideoInput(dto.input);

      if (
        dto.provider !== ManagedInferenceProvider.FAL &&
        dto.provider !== ManagedInferenceProvider.REPLICATE &&
        dto.provider !== ManagedInferenceProvider.GENFEEDAI
      ) {
        throw new BadRequestException(
          `Unsupported managed inference video provider: ${dto.provider}`,
        );
      }

      if (dto.provider === ManagedInferenceProvider.GENFEEDAI) {
        const enabled =
          await this.managedInferenceRuntimeService.hasDedicatedInstanceForOrg(
            organizationId,
            'videos',
          );

        if (!enabled) {
          throw new ForbiddenException(
            'GenfeedAI managed video provider is not enabled for this organization',
          );
        }
      }

      return;
    }

    throw new BadRequestException(
      `Unsupported managed inference operation: ${dto.operation}`,
    );
  }

  private getActivitySource(dto: ManagedInferenceRequestDto): ActivitySource {
    return dto.operation === ManagedInferenceOperation.VIDEO
      ? ActivitySource.VIDEO_GENERATION
      : ActivitySource.IMAGE_GENERATION;
  }
}
