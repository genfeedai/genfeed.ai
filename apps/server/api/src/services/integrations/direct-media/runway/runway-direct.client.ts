import {
  type DirectMediaCancellation,
  type DirectMediaClient,
  type DirectMediaCredentialValidation,
  type DirectMediaPollResult,
  DirectMediaProviderError,
  type DirectMediaRequestContext,
  type DirectMediaSubmission,
  type DirectMediaTask,
  type DirectMediaTransport,
  type PreparedDirectMediaRequest,
} from '@api/services/integrations/direct-media/direct-media.types';
import {
  requestDirectMediaEmpty,
  requestDirectMediaJson,
  submitDirectMedia,
} from '@api/services/integrations/direct-media/direct-media-transport';
import { compileRunwayDirectRequest } from '@api/services/integrations/direct-media/runway/runway-direct.contract';

const PERCENT_ENCODED_BYTES_PATTERN = /%[0-9a-f]{2}/gi;
const LINE_BREAK_CHAR_PATTERN = /[\r\n]/;

const ORIGIN = 'https://api.dev.runwayml.com';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function invalid(isSubmissionUncertain = false): never {
  throw new DirectMediaProviderError(
    'PROVIDER_RESPONSE_INVALID',
    'Runway returned an invalid response.',
    isSubmissionUncertain,
  );
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
// Provider metadata must never persist or expose the ephemeral account credential.
function hasCredentialReflection(value: string, apiKey: string): boolean {
  if (!apiKey) return false;
  let decoded = value;
  for (let pass = 0; pass < 3; pass++) {
    if (decoded.includes(apiKey)) return true;
    const next = decoded.replace(
      PERCENT_ENCODED_BYTES_PATTERN,
      (encoded: string) =>
        String.fromCharCode(Number.parseInt(encoded.slice(1), 16)),
    );
    if (next === decoded) return false;
    decoded = next;
  }
  return decoded.includes(apiKey);
}

function taskUrl(task: DirectMediaTask, apiKey: string): string {
  if (
    typeof task.externalId !== 'string' ||
    !UUID.test(task.externalId) ||
    hasCredentialReflection(task.externalId, apiKey) ||
    (task.model !== undefined &&
      !['gen4.5', 'gen4_image_turbo'].includes(task.model))
  )
    throw new DirectMediaProviderError(
      'RUNWAY_TASK_INVALID',
      'Invalid Runway task identity.',
    );
  const url = `${ORIGIN}/v1/tasks/${task.externalId}`;
  if (
    task.pollingUrl !== undefined &&
    (task.pollingUrl !== url ||
      hasCredentialReflection(task.pollingUrl, apiKey))
  )
    throw new DirectMediaProviderError(
      'RUNWAY_TASK_INVALID',
      'Invalid Runway task identity.',
    );
  return url;
}
function headers(context: DirectMediaRequestContext): Record<string, string> {
  if (!context.apiKey || LINE_BREAK_CHAR_PATTERN.test(context.apiKey))
    throw new DirectMediaProviderError(
      'PROVIDER_ACCESS_DENIED',
      'A valid Runway credential is required.',
    );
  return {
    Authorization: `Bearer ${context.apiKey}`,
    'X-Runway-Version': '2024-11-06',
    'Content-Type': 'application/json',
  };
}
function validatePrepared(request: PreparedDirectMediaRequest): void {
  const body = record(request.body);
  const references =
    body.referenceImages === undefined
      ? body.promptImage === undefined
        ? []
        : [{ url: body.promptImage as string }]
      : Array.isArray(body.referenceImages)
        ? body.referenceImages.map((value) => ({
            url: record(value).uri as string,
          }))
        : invalid();
  const compiled = compileRunwayDirectRequest({
    model: request.model,
    mode: request.mode,
    prompt: body.promptText as string,
    references,
    aspectRatio: body.ratio as string,
    durationSeconds: body.duration as number | undefined,
    seed: body.seed as number | undefined,
  });
  if (
    request.provider !== 'runway' ||
    request.contractVersion !== compiled.contractVersion ||
    request.endpoint !== compiled.endpoint ||
    body.model !== request.model ||
    Object.keys(body).length !== Object.keys(compiled.body).length ||
    Object.entries(compiled.body).some(
      ([key, value]) => JSON.stringify(body[key]) !== JSON.stringify(value),
    )
  )
    throw new DirectMediaProviderError(
      'RUNWAY_CONTRACT_INVALID',
      'Runway request does not match the reviewed model contract.',
    );
}
export class RunwayDirectClient implements DirectMediaClient {
  constructor(private readonly transport: DirectMediaTransport = fetch) {}
  async validateCredential(
    context: DirectMediaRequestContext,
  ): Promise<DirectMediaCredentialValidation> {
    try {
      const response = record(
        await requestDirectMediaJson(
          this.transport,
          `${ORIGIN}/v1/organization`,
          { method: 'GET', headers: headers(context), signal: context.signal },
        ),
      );
      if (
        !Number.isInteger(response.creditBalance) ||
        (response.creditBalance as number) < 0
      )
        invalid();
      return { isValid: true };
    } catch (error) {
      return {
        isValid: false,
        error:
          error instanceof DirectMediaProviderError
            ? error.code
            : 'PROVIDER_VALIDATION_FAILED',
      };
    }
  }
  async submit(
    request: PreparedDirectMediaRequest,
    context: DirectMediaRequestContext,
  ): Promise<DirectMediaSubmission> {
    validatePrepared(request);
    const requestHeaders = headers(context);
    const body = JSON.stringify(request.body);
    if (context.signal?.aborted)
      throw new DirectMediaProviderError(
        'PROVIDER_REQUEST_ABORTED',
        'Provider submission was aborted before it started.',
      );
    await context.onProviderSubmissionStarted?.();
    const response = await submitDirectMedia(
      'runway',
      context,
      requestDirectMediaJson(this.transport, `${ORIGIN}${request.endpoint}`, {
        method: 'POST',
        headers: requestHeaders,
        body,
        signal: context.signal,
      }),
    );
    if (!response || typeof response !== 'object' || Array.isArray(response))
      invalid(true);
    const id = (response as Record<string, unknown>).id;
    if (
      typeof id !== 'string' ||
      !UUID.test(id) ||
      hasCredentialReflection(id, context.apiKey)
    )
      invalid(true);
    return { kind: 'task', externalId: id, model: request.model };
  }
  async poll(
    task: DirectMediaTask,
    context: DirectMediaRequestContext,
  ): Promise<DirectMediaPollResult> {
    const url = taskUrl(task, context.apiKey);
    const response = record(
      await requestDirectMediaJson(this.transport, url, {
        method: 'GET',
        headers: headers(context),
        signal: context.signal,
      }),
    );
    if (
      typeof response.id === 'string' &&
      hasCredentialReflection(response.id, context.apiKey)
    )
      invalid();
    switch (response.status) {
      case 'PENDING':
      case 'THROTTLED':
        return { status: 'queued' };
      case 'RUNNING':
        return { status: 'running' };
      case 'CANCELLED':
        return { status: 'cancelled' };
      case 'FAILED':
        return {
          status: 'failed',
          error: {
            code: 'RUNWAY_TASK_FAILED',
            message: 'Runway generation failed.',
          },
        };
      case 'SUCCEEDED': {
        if (!Array.isArray(response.output) || response.output.length === 0)
          invalid();
        const outputs = response.output.map((value) => {
          if (
            typeof value !== 'string' ||
            hasCredentialReflection(value, context.apiKey)
          )
            invalid();
          let url: URL;
          try {
            url = new URL(value);
          } catch {
            invalid();
          }
          if (url.protocol !== 'https:' || url.username || url.password)
            invalid();
          return { url: value };
        });
        return { status: 'succeeded', outputs };
      }
      default:
        invalid();
    }
  }
  async cancel(
    task: DirectMediaTask,
    context: DirectMediaRequestContext,
  ): Promise<DirectMediaCancellation> {
    const url = taskUrl(task, context.apiKey);
    const state = record(
      await requestDirectMediaJson(this.transport, url, {
        method: 'GET',
        headers: headers(context),
        signal: context.signal,
      }),
    );
    if (
      typeof state.id === 'string' &&
      hasCredentialReflection(state.id, context.apiKey)
    )
      invalid();
    if (state.status === 'CANCELLED') return { status: 'confirmed' };
    if (state.status === 'FAILED' || state.status === 'SUCCEEDED')
      return { status: 'unsupported' };
    if (!['PENDING', 'THROTTLED', 'RUNNING'].includes(state.status as string))
      invalid();
    await requestDirectMediaEmpty(this.transport, url, {
      method: 'DELETE',
      headers: headers(context),
      signal: context.signal,
    });
    return { status: 'requested' };
  }
}
