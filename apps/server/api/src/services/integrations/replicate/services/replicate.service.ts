import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { MissingProviderKeyException } from '@api/helpers/exceptions/missing-provider-key/missing-provider-key.exception';
import { buildReplicateStructuredPrompt } from '@api/services/integrations/llm/replicate-structured-prompt.util';
import { runStructuredCompletion } from '@api/services/integrations/llm/structured-output.util';
import type {
  OpenRouterMessage,
  OpenRouterMessageContentPart,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { isOpenRouterTextModel } from '@api/services/integrations/openrouter/openrouter-model.util';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { toReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { resolvePredictionTarget } from '@api/services/integrations/replicate/helpers/replicate-prediction-target.util';
import { ReplicateQuotaCircuitBreaker } from '@api/services/integrations/replicate/helpers/replicate-quota-circuit-breaker';
import { createPredictionRetryingThrottle } from '@api/services/integrations/replicate/helpers/replicate-throttle-retry.util';
import { readAlignedWords } from '@api/services/whisper/speech-words.util';
import {
  canReceiveProviderWebhooks,
  isCloudDeployment,
} from '@genfeedai/config';
import type { SpeechWord } from '@genfeedai/contracts/interfaces';
import { unwrapFencedJson } from '@genfeedai/helpers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable, Optional } from '@nestjs/common';
import Replicate from 'replicate';
import type { ZodType } from 'zod';
import type { ReplicateStructuredTextParams } from '../dto/replicate-structured-text.dto';
import type { ReplicateTextCompletion } from '../dto/replicate-text-completion.dto';

const DESTINATION_KEYWORD_PATTERN = /destination/i;

function readPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    return undefined;
  }
  return value;
}

function readFiniteNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  return value;
}

/** Only an explicit opt-out is forwarded; reasoning stays on the model default otherwise. */
function isReasoningDisabled(value: unknown): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as { enabled?: unknown }).enabled === false
  );
}

function hasMediaUrl(value: unknown): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { url?: unknown }).url === 'string' &&
    (value as { url: string }).url.length > 0
  );
}

function isOpenRouterContentPart(
  value: unknown,
): value is OpenRouterMessageContentPart {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const part = value as Record<string, unknown>;
  switch (part.type) {
    case 'text':
      return typeof part.text === 'string';
    case 'image_url':
      return hasMediaUrl(part.image_url);
    default:
      return false;
  }
}

function isOpenRouterMessage(value: unknown): value is OpenRouterMessage {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as { content?: unknown; role?: unknown };
  const hasValidContent =
    typeof candidate.content === 'string' ||
    (Array.isArray(candidate.content) &&
      candidate.content.length > 0 &&
      candidate.content.every(isOpenRouterContentPart));
  return (
    hasValidContent &&
    (candidate.role === 'assistant' ||
      candidate.role === 'system' ||
      candidate.role === 'user')
  );
}

/**
 * Replicate-shaped `images` URLs as OpenAI-compatible `image_url` parts.
 * Media the call cannot send fails it: completing without the asset would
 * bill a blind answer. Text models take no video; callers send sampled frames
 * as images instead.
 */
function toImageContentParts(
  input: Record<string, unknown>,
): OpenRouterMessageContentPart[] {
  if (input.videos !== undefined) {
    throw new Error(
      'Text completion cannot read video; send sampled frames as images',
    );
  }
  if (input.images === undefined) {
    return [];
  }
  const urls = typeof input.images === 'string' ? [input.images] : input.images;
  if (
    !Array.isArray(urls) ||
    !urls.every((url) => typeof url === 'string' && url.length > 0)
  ) {
    throw new Error('Text completion images must be URL strings');
  }
  return (urls as string[]).map((url) => ({
    image_url: { url },
    type: 'image_url',
  }));
}

function withMediaContent(
  messages: OpenRouterMessage[],
  mediaParts: OpenRouterMessageContentPart[],
): OpenRouterMessage[] {
  if (mediaParts.length === 0) {
    return messages;
  }
  const userIndex = messages.map((message) => message.role).lastIndexOf('user');
  if (userIndex < 0) {
    return [...messages, { content: mediaParts, role: 'user' }];
  }
  return messages.map((message, index) => {
    if (index !== userIndex) {
      return message;
    }
    const textParts: OpenRouterMessageContentPart[] =
      typeof message.content === 'string'
        ? [{ text: message.content, type: 'text' }]
        : (message.content ?? []);
    return { ...message, content: [...textParts, ...mediaParts] };
  });
}

@Traced()
@Injectable()
export class ReplicateService {
  private readonly constructorName: string = String(this.constructor.name);
  private readonly quotaCircuitBreaker = new ReplicateQuotaCircuitBreaker();
  // Eager initialization - create client in constructor to avoid race conditions
  // NestJS creates singleton services, so this runs once at startup
  public client: Replicate;

  private readonly ratios: Record<string, string> = {
    '512:512': '1:1',
    '576:1024': '9:16',
    '720:1280': '9:16',
    '1024:576': '16:9',
    // Square (1:1)
    '1024:1024': '1:1',

    // Ultra-wide Portrait (1:2)
    '1024:2048': '1:2',
    '1080:1080': '1:1',

    // Portrait (9:16)
    '1080:1920': '9:16',
    '1280:720': '16:9',

    // Portrait (3:4)
    '1440:1920': '3:4',

    // Landscape (16:9)
    '1920:1080': '16:9',

    // Landscape (4:3)
    '1920:1440': '4:3',

    // Ultra-wide Landscape (2:1)
    '2048:1024': '2:1',
  };

  constructor(
    private readonly platformSettingsService: PlatformSettingsService,
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    @Optional() private readonly openRouterService?: OpenRouterService,
  ) {
    // Eager initialization - create client in constructor to avoid race conditions
    this.client = new Replicate({
      auth: this.configService.get('REPLICATE_KEY'),
    });
  }

  private getClientForRequest(apiKeyOverride?: string): Replicate {
    if (apiKeyOverride) {
      return new Replicate({ auth: apiKeyOverride });
    }
    if (!this.configService.get('REPLICATE_KEY')?.trim()) {
      throw new MissingProviderKeyException('Replicate', 'REPLICATE_KEY');
    }
    return this.client;
  }

  /**
   * Register a Replicate completion webhook only when this deployment is
   * cloud-mode AND the webhook base URL is reachable from the public internet.
   * Local SaaS (`GENFEED_CLOUD=true` + `api.genfeed.localhost`) must poll
   * instead — Replicate cannot POST to Portless hosts.
   */
  private resolveCompletionWebhookUrl(
    workflowContinuationId?: string,
  ): string | undefined {
    if (!isCloudDeployment()) {
      return undefined;
    }

    const webhooksBase = this.configService.get('GENFEEDAI_WEBHOOKS_URL');
    if (!canReceiveProviderWebhooks(webhooksBase)) {
      this.loggerService.warn(
        `${this.constructorName} skipping Replicate webhook — base URL is not publicly reachable`,
        { webhooksBase: webhooksBase || null },
      );
      return undefined;
    }

    const callbackUrl = `${webhooksBase}/v1/webhooks/replicate/callback`;
    return workflowContinuationId
      ? `${callbackUrl}?workflowContinuationId=${encodeURIComponent(workflowContinuationId)}`
      : callbackUrl;
  }

  public async runModel(
    modelIdentifier: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
    workflowContinuationId?: string,
    onProviderSubmissionStarted?: () => unknown,
    isCompletionWebhookEnabled = true,
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      const target = resolvePredictionTarget(modelIdentifier);
      this.loggerService.log(`${url} started`, {
        input,
        modelIdentifier,
        target,
      });

      const client = this.getClientForRequest(apiKeyOverride);
      if (!apiKeyOverride) {
        this.quotaCircuitBreaker.assertClosed(this.loggerService, url);
      }
      // A BYOK prediction lives in the customer's Replicate account, whose
      // deliveries are signed with that account's secret. The platform
      // callback can only authenticate platform-account deliveries, so BYOK
      // callers complete by polling with the same key instead.
      const webhookUrl =
        apiKeyOverride || !isCompletionWebhookEnabled
          ? undefined
          : this.resolveCompletionWebhookUrl(workflowContinuationId);

      await onProviderSubmissionStarted?.();
      const res = await createPredictionRetryingThrottle(
        client,
        this.loggerService,
        {
          input,
          ...target,
          ...(webhookUrl && {
            webhook: webhookUrl,
            webhook_events_filter: ['completed'],
          }),
        },
      );

      if (!apiKeyOverride) this.quotaCircuitBreaker.recordSuccess();
      return res.id;
    } catch (error: unknown) {
      throw this.quotaCircuitBreaker.handleError(
        toReplicateProviderError(error),
        !apiKeyOverride,
        this.loggerService,
        url,
      );
    }
  }

  /**
   * Create a training job on Replicate using the Trainings API.
   * Falls back to configured trainer version if not provided.
   */
  public async runTraining(
    destination: `${string}/${string}`,
    input: {
      input_images: string;
      trigger_word: string;
      training_steps: number;
      seed?: number;
      lora_type?: string;
    },
    trainerVersion?: string,
    apiKeyOverride?: string,
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      // Use provided trainer version or default from config
      const versionString =
        trainerVersion ||
        (await this.platformSettingsService.getFeatureSettings())
          .replicateTrainerModel;

      // Expect format like: "replicate/fast-flux-trainer:<hash>"
      const [ownerModel, version] = String(versionString).split(':');
      const [owner, model] = String(ownerModel).split('/');

      this.loggerService.log(`${url} started`, {
        destination,
        input,
        model,
        owner,
        version,
      });

      const client = this.getClientForRequest(apiKeyOverride);
      // Same rule as runModel: the platform callback cannot authenticate a
      // delivery signed by the customer's Replicate account.
      const webhookUrl = apiKeyOverride
        ? undefined
        : this.resolveCompletionWebhookUrl();

      const attempt = async () =>
        client.trainings.create(owner, model, version, {
          destination,
          input,
          ...(webhookUrl && {
            webhook: webhookUrl,
            webhook_events_filter: ['completed'],
          }),
        });

      try {
        const training = await attempt();
        return training.id;
      } catch (error: unknown) {
        const message = (error as Error)?.message || '';
        const apiError = error as {
          detail?: string;
          status?: number;
          code?: string;
        };
        const detail = apiError?.detail || '';
        const status = apiError?.status || apiError?.code;

        const destinationMissing =
          status === 404 ||
          DESTINATION_KEYWORD_PATTERN.test(message) ||
          DESTINATION_KEYWORD_PATTERN.test(detail);

        if (destinationMissing) {
          const [destOwner, destModel] = String(destination).split('/');
          this.loggerService.warn(
            `${url} destination missing, creating model then retrying`,
          );

          await client.models.create(destOwner, destModel, {
            hardware:
              (await this.platformSettingsService.getFeatureSettings())
                .replicateModelHardware || 'gpu-t4',
            visibility:
              (await this.platformSettingsService.getFeatureSettings())
                .replicateModelVisibility || 'private',
          });

          const training = await attempt();
          return training.id;
        }

        throw error;
      }
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public async getPrediction(
    id: string,
    apiKeyOverride?: string,
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      this.loggerService.log(`${url} started`, { id });

      const client = this.getClientForRequest(apiKeyOverride);
      const res = await client.predictions.get(id);

      return res;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public async getTraining(
    id: string,
    apiKeyOverride?: string,
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      this.loggerService.log(`${url} started`, { id });

      const client = this.getClientForRequest(apiKeyOverride);
      const res = await client.trainings.get(id);

      return res;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public async cancelPrediction(
    id: string,
    apiKeyOverride?: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      this.loggerService.log(`${url} started`, { id });

      const client = this.getClientForRequest(apiKeyOverride);
      await client.predictions.cancel(id);
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public generateImageToVideo(
    version: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
  ): Promise<string> {
    return this.runModel(version, input, apiKeyOverride);
  }

  public generateTextToVideo(
    version: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
    onProviderSubmissionStarted?: () => unknown,
    isCompletionWebhookEnabled = true,
  ): Promise<string> {
    return isCompletionWebhookEnabled
      ? this.runModel(
          version,
          input,
          apiKeyOverride,
          undefined,
          onProviderSubmissionStarted,
        )
      : this.runModel(
          version,
          input,
          apiKeyOverride,
          undefined,
          onProviderSubmissionStarted,
          false,
        );
  }

  public generateTextToImage(
    version: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
    onProviderSubmissionStarted?: () => unknown,
    isCompletionWebhookEnabled = true,
  ): Promise<string> {
    if (!isCompletionWebhookEnabled)
      return this.runModel(
        version,
        input,
        apiKeyOverride,
        undefined,
        onProviderSubmissionStarted,
        false,
      );
    return onProviderSubmissionStarted
      ? this.runModel(
          version,
          input,
          apiKeyOverride,
          undefined,
          onProviderSubmissionStarted,
        )
      : this.runModel(version, input, apiKeyOverride);
  }

  public async enhanceVideo(
    videoUrl: string,
    apiKeyOverride?: string,
  ): Promise<string> {
    return this.runModel(
      'topazlabs/video-upscale',
      {
        target_fps: (await this.platformSettingsService.getFeatureSettings())
          .replicateTargetFps,
        target_resolution: (
          await this.platformSettingsService.getFeatureSettings()
        ).replicateTargetResolution,
        video: videoUrl,
      },
      apiKeyOverride,
    );
  }

  /**
   * Generate text completion using LLM models via Replicate
   * Uses webhook callback for async completion (same pattern as video/image)
   *
   * @param version - Model version string (e.g., 'meta/meta-llama-3.1-405b-instruct')
   * @param input - Model-specific input parameters
   * @returns Prediction ID for tracking
   */
  public generateTextCompletion(
    version: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
  ): Promise<string> {
    return this.runModel(version, input, apiKeyOverride);
  }

  /**
   * Generate text and wait for the result.
   * Text LLMs complete through OpenRouter. Image, video, and voice stay on
   * Replicate via runModel.
   */
  public async generateTextCompletionSync(
    modelIdentifier: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
  ): Promise<string> {
    const { text } = await this.generateTextCompletionWithUsage(
      modelIdentifier,
      input,
      apiKeyOverride,
    );
    return text;
  }

  /**
   * {@link generateTextCompletionSync} plus the usage the provider reported.
   * OpenRouter reports its USD charge and token counts (reasoning included),
   * so callers bill the call that ran, not an estimate. Replicate predictions
   * report neither: `usage` is undefined and callers fall back to estimating.
   */
  public async generateTextCompletionWithUsage(
    modelIdentifier: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
  ): Promise<ReplicateTextCompletion> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    if (isOpenRouterTextModel(modelIdentifier)) {
      return this.completeOpenRouterText(
        modelIdentifier,
        input,
        apiKeyOverride,
      );
    }
    try {
      const target = resolvePredictionTarget(modelIdentifier);
      this.loggerService.log(`${url} started`, {
        input,
        modelIdentifier,
        target,
      });

      const client = this.getClientForRequest(apiKeyOverride);
      const prediction = await client.predictions.create({
        input,
        ...target,
      });

      // Wait for the prediction to complete
      const result = await client.wait(prediction);

      // Handle different output formats (string or array of tokens)
      const output = Array.isArray(result.output)
        ? result.output.join('')
        : String(result.output || '');

      this.loggerService.log(`${url} completed`, {
        id: result.id,
        outputLength: output.length,
      });

      return { text: output };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  private async completeOpenRouterText(
    modelIdentifier: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
  ): Promise<ReplicateTextCompletion> {
    if (!this.openRouterService) {
      throw new Error('OpenRouter is not configured for text generation');
    }

    const messages = this.toOpenRouterMessages(input);
    const maxTokens = readPositiveInteger(input.max_tokens);
    const temperature = readFiniteNumber(input.temperature);
    const response = await this.openRouterService.chatCompletion(
      {
        max_tokens: maxTokens,
        messages,
        model: modelIdentifier,
        ...(isReasoningDisabled(input.reasoning)
          ? { reasoning: { enabled: false } }
          : {}),
        temperature,
      },
      apiKeyOverride,
    );
    const content = response.choices[0]?.message?.content;
    return {
      text: typeof content === 'string' ? content.trim() : '',
      usage: response.usage,
    };
  }

  private toOpenRouterMessages(
    input: Record<string, unknown>,
  ): OpenRouterMessage[] {
    const mediaParts = toImageContentParts(input);
    if (Array.isArray(input.messages)) {
      return withMediaContent(
        input.messages.filter(isOpenRouterMessage),
        mediaParts,
      );
    }

    const prompt = typeof input.prompt === 'string' ? input.prompt : '';
    const system =
      (typeof input.system_prompt === 'string' && input.system_prompt) ||
      (typeof input.system_instruction === 'string' &&
        input.system_instruction) ||
      '';
    const messages: OpenRouterMessage[] = [];
    if (system.trim()) {
      messages.push({ content: system, role: 'system' });
    }
    messages.push({ content: prompt, role: 'user' });
    return withMediaContent(messages, mediaParts);
  }

  /**
   * Schema-validated text completion.
   *
   * Replicate proxies other vendors' text models and exposes no schema
   * enforcement, so the JSON Schema rides in the prompt and the answer is
   * validated with zod. Behaviour then matches every enforcing route: one
   * repair retry, then `LlmStructuredOutputError` with the failing fields.
   * `onAttempt` fires once per model call so callers keep billing every
   * completion they paid for, repair included.
   */
  public async generateStructuredTextSync<TResult>(
    modelIdentifier: string,
    params: ReplicateStructuredTextParams<TResult>,
    apiKeyOverride?: string,
  ): Promise<TResult> {
    const { input, beforeAttempt, onAttempt, prompt, schema, schemaName } =
      params;
    const schemaPrompt = buildReplicateStructuredPrompt(
      prompt,
      schema,
      schemaName,
    );

    return runStructuredCompletion({
      attempt: async (repair) => {
        const attemptInput = {
          ...input,
          prompt: repair
            ? [
                schemaPrompt,
                `Your previous answer:\n${repair.previousRaw}`,
                repair.instruction,
              ].join('\n\n')
            : schemaPrompt,
        };
        await beforeAttempt?.(attemptInput);
        const { text: output, usage } =
          await this.generateTextCompletionWithUsage(
            modelIdentifier,
            attemptInput,
            apiKeyOverride,
          );
        await onAttempt?.(attemptInput, output, usage);

        // Replicate proxies chat models that habitually fence their answer;
        // the wrapper is transport, and the schema still decides the content.
        return unwrapFencedJson(output);
      },
      schema: schema as ZodType<TResult>,
      schemaName,
    });
  }

  public getAspectRatio(width?: number, height?: number): string {
    if (!width || !height) {
      return '16:9'; // Default to landscape
    }

    // Check if we have an exact match
    const key = `${width}:${height}`;
    if (this.ratios[key]) {
      return this.ratios[key];
    }

    // Calculate the aspect ratio
    const gcd = this.calculateGCD(width, height);
    const aspectWidth = width / gcd;
    const aspectHeight = height / gcd;

    // Map to closest standard ratio
    const ratio = aspectWidth / aspectHeight;

    if (Math.abs(ratio - 1) < 0.1) {
      return '1:1'; // Square
    }
    if (Math.abs(ratio - 16 / 9) < 0.1) {
      return '16:9'; // Landscape
    }
    if (Math.abs(ratio - 9 / 16) < 0.1) {
      return '9:16'; // Portrait
    }
    if (Math.abs(ratio - 4 / 3) < 0.1) {
      return '4:3'; // Classic TV
    }
    if (Math.abs(ratio - 3 / 4) < 0.1) {
      return '3:4'; // Portrait classic
    }
    if (Math.abs(ratio - 2 / 1) < 0.1) {
      return '2:1'; // Ultra-wide landscape
    }
    if (Math.abs(ratio - 1 / 2) < 0.1) {
      return '1:2'; // Ultra-wide portrait
    }

    // Default based on orientation
    return width > height ? '16:9' : '9:16';
  }

  private calculateGCD(a: number, b: number): number {
    return b === 0 ? a : this.calculateGCD(b, a % b);
  }

  /**
   * Parse and transform input parameters for a Replicate model run.
   * Handles VEO-3 JSON prompt wrapping, num_outputs for trained models, etc.
   */
  public parseReplicateInput(
    model: string,
    params: Record<string, unknown>,
  ): Record<string, unknown> {
    const input: Record<string, unknown> = { ...params };

    // Include num_outputs for trained/owned models
    const owner = this.configService.get('REPLICATE_OWNER');
    if (owner && typeof model === 'string' && model.startsWith(`${owner}/`)) {
      if (params.outputs !== undefined) {
        input.num_outputs = params.outputs;
      }
    }

    // Google VEO models require JSON-formatted prompt with elements
    const isGoogleModel =
      typeof model === 'string' && model.startsWith('google/');

    if (isGoogleModel) {
      const isVeo3 = model === 'google/veo-3' || model === 'google/veo-3-fast';
      const elements: Record<string, unknown> = {};

      if (isVeo3) {
        const speech =
          typeof params.speech === 'string' ? params.speech.trim() : '';
        if (speech) {
          elements.speech = speech;
        }
      }

      const jsonPrompt: Record<string, unknown> = {
        elements,
        prompt: params.prompt,
      };

      input.prompt = JSON.stringify(jsonPrompt);
    }

    return input;
  }

  public async separateDialogue(
    videoUrl: string,
    apiKeyOverride?: string,
  ): Promise<{ backgroundUrl: string }> {
    const client = this.getClientForRequest(apiKeyOverride);
    const prediction = await client.predictions.create({
      version:
        '25a173108cff36ef9f80f854c162d01df9e6528be175794b81158fa03836d953',
      input: { audio: videoUrl, stem: 'vocals', output_format: 'wav' },
    });
    const result = await client.wait(prediction);
    const output: unknown = result.output;
    if (
      result.status !== 'succeeded' ||
      !output ||
      typeof output !== 'object' ||
      !('other' in output) ||
      typeof output.other !== 'string'
    ) {
      throw new Error(
        'Dialogue separation did not return a background audio stem',
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(output.other);
    } catch {
      throw new Error('Dialogue separation returned an invalid background URL');
    }
    if (parsed.protocol !== 'https:')
      throw new Error(
        'Dialogue separation returned an insecure background URL',
      );
    return { backgroundUrl: parsed.href };
  }

  /**
   * Transcribe audio with a start and end for every word. The Whisper version
   * `transcribeAudio` pins returns segments only, so this one uses WhisperX.
   */
  public async transcribeWords(
    audio: { data: Buffer; filename: string },
    apiKeyOverride?: string,
  ): Promise<SpeechWord[]> {
    const client = this.getClientForRequest(apiKeyOverride);
    const prediction = await client.predictions.create({
      input: {
        align_output: true,
        audio_file: `data:${this.getMimeType(audio.filename)};base64,${audio.data.toString('base64')}`,
      },
      version:
        '655845d6190ef70573c669245f245892cd039df4b880a1e3a65852c09252f5cc',
    });
    const result = await client.wait(prediction);
    if (result.status !== 'succeeded') {
      throw new Error(
        `Word transcription did not finish (status ${result.status})`,
      );
    }
    const output = result.output as {
      detected_language?: unknown;
      segments?: unknown;
    } | null;
    const words = readAlignedWords(output?.segments);
    if (!words) {
      throw new Error(
        `Word transcription returned no word times (language ${String(output?.detected_language ?? 'unknown')})`,
      );
    }
    return words;
  }

  /**
   * Transcribe audio using Whisper model via Replicate
   * Supports both URL and buffer inputs
   *
   * @param options - Audio transcription options
   * @returns Transcription result with text, language, and duration
   */
  public async transcribeAudio(
    options: {
      audio: {
        type: 'buffer' | 'url';
        data?: Buffer;
        filename?: string;
        url?: string;
      };
      language?: string;
      prompt?: string;
    },
    apiKeyOverride?: string,
  ): Promise<{
    text: string;
    language: string;
    duration: number;
    confidence?: number;
    segments?: Array<{
      start: number;
      end: number;
      text: string;
      words?: Array<{ start: number; end: number; word: string }>;
    }>;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      this.loggerService.log(`${url} started`, {
        audioType: options.audio.type,
        hasPrompt: !!options.prompt,
        language: options.language,
      });

      let audioInput: string;

      if (options.audio.type === 'buffer') {
        if (!options.audio.data) {
          throw new Error('Buffer data is required for buffer type');
        }
        // Convert buffer to data URI for Replicate
        const mimeType = this.getMimeType(
          options.audio.filename || 'audio.mp3',
        );
        const base64Data = options.audio.data.toString('base64');
        audioInput = `data:${mimeType};base64,${base64Data}`;
      } else {
        if (!options.audio.url) {
          throw new Error('URL is required for url type');
        }
        audioInput = options.audio.url;
      }

      const input: Record<string, unknown> = {
        audio: audioInput,
      };

      // Add optional language parameter (Whisper uses ISO 639-1 codes)
      if (options.language && options.language !== 'auto') {
        input.language = options.language;
      }

      // Add optional prompt parameter for context
      if (options.prompt) {
        input.initial_prompt = options.prompt;
      }

      // Community models require a pinned version; the model endpoint is official-only.
      const client = this.getClientForRequest(apiKeyOverride);
      const prediction = await client.predictions.create({
        input,
        version:
          '8099696689d249cf8b122d833c36ac3f75505c666a395ca40ef26f68e7d3d16e',
      });

      // Wait for the prediction to complete
      const result = await client.wait(prediction);

      // Parse the Whisper output
      const output = result.output as {
        transcription?: string;
        detected_language?: string;
        text?: string;
        language?: string;
        segments?: Array<{
          start: number;
          end: number;
          text: string;
          words?: Array<{ start: number; end: number; word: string }>;
        }>;
      };

      const text = output.transcription ?? output.text ?? '';
      const language = output.detected_language ?? output.language ?? 'unknown';

      // Calculate duration from segments if available
      let duration = 0;
      if (output.segments && output.segments.length > 0) {
        const lastSegment = output.segments[output.segments.length - 1];
        duration = lastSegment.end || 0;
      }

      this.loggerService.log(`${url} completed`, {
        duration,
        id: result.id,
        language,
        textLength: text.length,
      });

      return {
        confidence: undefined, // Whisper doesn't provide confidence scores
        duration,
        language,
        segments: output.segments,
        text,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  private getMimeType(filename: string): string {
    const extension = filename.toLowerCase().split('.').pop();

    const mimeTypes: Record<string, string> = {
      flac: 'audio/flac',
      m4a: 'audio/mp4',
      mp3: 'audio/mpeg',
      mp4: 'audio/mp4',
      ogg: 'audio/ogg',
      wav: 'audio/wav',
      webm: 'audio/webm',
    };

    return mimeTypes[extension || ''] || 'audio/mpeg';
  }
}
