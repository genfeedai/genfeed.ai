import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import {
  MCP_ACTION_ORIGIN_PROOF_HEADER,
  MCP_CONFIRMATION_PROOF_HEADER,
  MCP_WORKFLOW_REVIEW_PROOF_HEADER,
  MCP_YOUTUBE_APPROVAL_PROOF_HEADER,
} from '@genfeedai/contracts';
import {
  MCP_ORGANIZATION_HEADER,
  UNATTRIBUTED_FORWARDED_HEADER,
  UNATTRIBUTED_FORWARDED_VALUE,
} from '@genfeedai/contracts/constants';
import {
  deserializeResource,
  type JsonApiResponseDocument,
} from '@genfeedai/helpers/data/json-api/json-api.helper';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ConfigService } from '@mcp/config/config.service';
import { describeToolArguments } from '@mcp/services/mcp-request-event.util';
import { resolveApiBaseUrl } from '@mcp/shared/utils/api-url.util';
import {
  createMcpConfirmationProof,
  createMcpOriginProof,
  createMcpWorkflowReviewProof,
  createMcpYoutubeApprovalProof,
} from '@mcp/shared/utils/mcp-origin-proof.util';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import type { HttpService } from '@nestjs/axios';
import type { AxiosInstance, AxiosResponse } from 'axios';

import type { ApiError } from './client.types';

const DIGITS_ONLY_PATTERN = /^\d+$/;

function isHeaderRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const CAUSE_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;

/**
 * The API's own error code for a failure (`INSUFFICIENT_CREDITS`,
 * `VALIDATION_FAILED`), kept as evidence. Only a short code-shaped token
 * passes, so no message, id or user text travels with it.
 */
function readCauseCode(error: ApiError): string | undefined {
  const data: unknown = error.response?.data;
  if (!isHeaderRecord(data)) return undefined;
  const first = Array.isArray(data.errors) ? data.errors[0] : undefined;
  const candidate =
    typeof data.code === 'string'
      ? data.code
      : isHeaderRecord(first) && typeof first.code === 'string'
        ? first.code
        : undefined;
  return candidate && CAUSE_CODE_PATTERN.test(candidate)
    ? candidate
    : undefined;
}

export function readRetryAfterSeconds(error: ApiError): number | undefined {
  const headers = error.response?.headers;
  if (!isHeaderRecord(headers)) return undefined;
  const fromGetter =
    typeof headers.get === 'function' ? headers.get('retry-after') : undefined;
  const raw =
    typeof fromGetter === 'string'
      ? fromGetter
      : (headers['retry-after'] ?? headers['Retry-After']);
  if (typeof raw !== 'string' || !DIGITS_ONLY_PATTERN.test(raw))
    return undefined;
  const seconds = Number(raw);
  return seconds > 0 ? seconds : undefined;
}

/**
 * Low-level HTTP foundation shared by every domain client.
 *
 * Owns the single axios instance — so {@link setBearerToken} propagates to all
 * sub-clients that compose this base — plus the canonical request/error shell
 * and the JSON:API response-unwrap helpers. Domain clients receive one instance
 * of this class and route every call through {@link request}, which replaces the
 * ~52 copies of try/catch/logError/throw that previously lived inline.
 */
export class BaseApiClient {
  private readonly http: AxiosInstance;
  private bearerToken: string;
  private readonly mcpOriginProof: string | undefined;
  /** The organization one tool call acts in; scoped, never shared between calls. */
  private readonly organizationScope = new AsyncLocalStorage<string>();
  private readonly confirmationScope = new AsyncLocalStorage<true>();
  private readonly mcpConfirmationProof: string | undefined;
  /** The approval id and proof of the YouTube call a member answered Approve on. */
  private readonly youtubeApprovalScope = new AsyncLocalStorage<string>();
  private readonly serviceApiKey: string | undefined;

  constructor(
    private readonly logger: LoggerService,
    httpService: HttpService,
    configService: ConfigService,
  ) {
    this.bearerToken = (configService.get('GENFEEDAI_API_KEY') as string) || '';
    this.serviceApiKey = configService.get('GENFEEDAI_API_KEY') as
      | string
      | undefined;
    this.mcpOriginProof = createMcpOriginProof(
      configService.get('GENFEEDAI_API_KEY') as string | undefined,
    );
    this.mcpConfirmationProof = createMcpConfirmationProof(
      configService.get('GENFEEDAI_API_KEY') as string | undefined,
    );
    const baseURL = resolveApiBaseUrl(
      configService.get('GENFEEDAI_API_URL') as string | undefined,
    );

    this.http = httpService.axiosRef.create({
      baseURL,
      headers: {
        Authorization: `Bearer ${this.bearerToken}`,
        'Content-Type': 'application/json',
        // Calls reach the API from this server's address, loopback on
        // self-host. Declare the end client unknown so the API never grants
        // admin power from that address.
        [UNATTRIBUTED_FORWARDED_HEADER]: UNATTRIBUTED_FORWARDED_VALUE,
        ...(this.mcpOriginProof
          ? {
              [MCP_ACTION_ORIGIN_PROOF_HEADER]: this.mcpOriginProof,
            }
          : {}),
      },
      timeout: 30000,
    });
    this.http.interceptors?.request.use((config) => {
      const organizationId = this.organizationScope.getStore();
      if (organizationId) {
        config.headers.set(MCP_ORGANIZATION_HEADER, organizationId);
      }
      const youtubeApprovalProof = this.youtubeApprovalScope.getStore();
      if (youtubeApprovalProof) {
        config.headers.set(
          MCP_YOUTUBE_APPROVAL_PROOF_HEADER,
          youtubeApprovalProof,
        );
      }
      if (this.confirmationScope.getStore() && this.mcpConfirmationProof) {
        config.headers.set(
          MCP_CONFIRMATION_PROOF_HEADER,
          this.mcpConfirmationProof,
        );
      }
      return config;
    });
  }

  /**
   * Run `work` with every API call it makes acting in `organizationId`. The
   * scope follows the async call chain, so concurrent tool calls for different
   * organizations never see each other's choice.
   */
  runInOrganization<T>(
    organizationId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.organizationScope.run(organizationId, work);
  }

  /**
   * Run `work` as a call the person confirmed in the conversation: every API
   * call in it carries the confirmation proof. The scope follows the async call
   * chain, so a concurrent unconfirmed call never inherits it.
   */
  runConfirmed<T>(work: () => Promise<T>): Promise<T> {
    return this.confirmationScope.run(true, work);
  }

  /**
   * Run `work` as a YouTube call the member answered Approve on, in the card or
   * prompt of their own client. Every API call in it carries a proof naming that
   * approval. Without a service key nothing is added and the API refuses the call.
   */
  runYoutubeApproved<T>(
    approvalId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const proof = createMcpYoutubeApprovalProof(this.serviceApiKey, approvalId);
    if (!proof) return work();
    return this.youtubeApprovalScope.run(proof, work);
  }

  /** The header proving a person gave this answer to this workflow review. */
  workflowReviewProofHeaders(
    executionId: string,
    nodeId: string,
    isApproved: boolean,
  ): Record<string, string> {
    const proof = createMcpWorkflowReviewProof(
      this.serviceApiKey,
      executionId,
      nodeId,
      isApproved,
    );
    return proof ? { [MCP_WORKFLOW_REVIEW_PROOF_HEADER]: proof } : {};
  }

  /**
   * Identifies whose answer a shared lookup holds: the caller's token and the
   * organization this call acts in. Only a hash, so no token reaches a map key
   * that a heap dump or a log could show.
   */
  lookupKey(): string {
    const organizationId = this.organizationScope.getStore() ?? '';
    return createHash('sha256')
      .update(`${this.bearerToken}\0${organizationId}`)
      .digest('hex');
  }

  setBearerToken(token: string): void {
    this.bearerToken = token;
    if (token) {
      this.http.defaults.headers.Authorization = `Bearer ${token}`;
    } else {
      delete this.http.defaults.headers.Authorization;
    }
    if (this.mcpOriginProof) {
      this.http.defaults.headers[MCP_ACTION_ORIGIN_PROOF_HEADER] =
        this.mcpOriginProof;
    } else {
      delete this.http.defaults.headers[MCP_ACTION_ORIGIN_PROOF_HEADER];
    }
  }

  /**
   * Canonical request shell. Runs `call` against the shared axios instance and,
   * on failure, logs once via {@link logError} then hands the error to
   * `onError` — which either throws (see {@link failWith} / {@link failWithDetail})
   * or returns a fallback value (e.g. an empty-analytics object).
   */
  async request<T>(
    operation: string,
    call: (http: AxiosInstance) => Promise<T>,
    onError: (error: ApiError) => T,
    {
      debugArguments,
      hasSensitiveErrorDetails = false,
    }: { debugArguments?: object; hasSensitiveErrorDetails?: boolean } = {},
  ): Promise<T> {
    if (debugArguments) {
      this.logger.debug(operation, describeToolArguments(debugArguments));
    }
    try {
      return await call(this.http);
    } catch (error: unknown) {
      const upstream = error as ApiError;
      const status = upstream.response?.status;
      const report = {
        causeCode: readCauseCode(upstream),
        invocationId: randomUUID(),
      };
      this.logError(
        operation,
        hasSensitiveErrorDetails
          ? {
              message: status
                ? `Upstream HTTP ${status}`
                : 'Upstream lookup failed',
              response: { status },
            }
          : upstream,
        report,
      );
      try {
        return onError(upstream);
      } catch (failure: unknown) {
        // The tool layer sees this error next. Marking it reported lets that
        // layer log the same failure as a follow-up with the same id instead of
        // a second, independent fault.
        if (failure instanceof McpUpstreamError) failure.report = report;
        throw failure;
      }
    }
  }

  /** Retain retry and status signals for a lookup without the upstream payload. */
  requestWithSafeFailure<T>(
    operation: string,
    call: (http: AxiosInstance) => Promise<T>,
    failureMessage: (status: number | undefined) => string,
  ): Promise<T> {
    return this.request(
      operation,
      call,
      (error) => {
        const status = error.response?.status;
        throw new McpUpstreamError(failureMessage(status), {
          retryAfterSeconds: readRetryAfterSeconds(error),
          status,
        });
      },
      { hasSensitiveErrorDetails: true },
    );
  }

  /** `onError` factory: throw a fixed message (the bare-throw methods). */
  failWith(message: string): (error: ApiError) => never {
    return (error: ApiError) => {
      // The message stays fixed so no upstream detail leaks, but the status and
      // retry hint travel with it: a 4xx is a refusal the caller is told about,
      // not a server fault, and a bare Error would hide that from the classifier.
      throw new McpUpstreamError(message, {
        retryAfterSeconds: readRetryAfterSeconds(error),
        status: error.response?.status,
      });
    };
  }

  /** `onError` factory: prefer the API-supplied error detail, else `defaultMessage`. */
  failWithDetail(defaultMessage: string): (error: ApiError) => never {
    return (error: ApiError) => {
      throw new McpUpstreamError(this.getErrorMessage(error, defaultMessage), {
        body: error.response?.data,
        retryAfterSeconds: readRetryAfterSeconds(error),
        status: error.response?.status,
      });
    };
  }

  /**
   * Whether the call ran out of time before any answer came back. The request
   * may have reached the API and still be running there, so a write that timed
   * out is not known to have failed.
   */
  isTimeout(error: ApiError): boolean {
    return (
      !error.response &&
      (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
    );
  }

  getErrorMessage(error: ApiError, defaultMessage: string): string {
    return error.response?.data?.errors?.[0]?.detail || defaultMessage;
  }

  logError(
    operation: string,
    error: ApiError,
    report?: { causeCode?: string; invocationId: string },
  ): void {
    const status = error.response?.status;
    // A 4xx is the API refusing the call (a held post, a conflict). The caller
    // gets the refusal, so only server faults and transport failures are errors.
    const log =
      typeof status === 'number' && status >= 400 && status < 500
        ? this.logger.warn.bind(this.logger)
        : this.logger.error.bind(this.logger);
    log(`Error ${operation}`, error.message, {
      data: error.response?.data,
      ...(report ?? {}),
    });
  }

  // ── Response unwrap helpers (JSON:API `{ data: { ... } }` envelope) ──

  /** `data.data` → `data` → `[]`. */
  unwrapList<T = unknown>(response: AxiosResponse): T[] {
    return (response.data?.data || response.data || []) as T[];
  }

  /** `data.data` → `data` (no fallback). */
  unwrapData<T = unknown>(response: AxiosResponse): T {
    return (response.data?.data || response.data) as T;
  }

  /** `data.data` → `data` → `{}`. */
  unwrapObject<T = Record<string, unknown>>(response: AxiosResponse): T {
    return (response.data?.data || response.data || {}) as T;
  }

  /**
   * A JSON:API resource as one plain object, with its related records (kept in
   * `included` on the wire) read into place.
   */
  unwrapResource<T>(response: AxiosResponse<JsonApiResponseDocument>): T {
    return deserializeResource<T>(response.data);
  }

  /** `data.data.attributes` → `data.data` → `{}`. */
  unwrapAttributes<T = Record<string, unknown>>(response: AxiosResponse): T {
    return (response.data?.data?.attributes || response.data?.data || {}) as T;
  }

  /**
   * Generic attribute POST proxy: posts `payload` and returns the created
   * resource's attributes. Intentionally unguarded — raw axios errors
   * propagate to the caller, matching prior behavior. Note the nullish (`??`)
   * unwrap here is deliberately distinct from {@link unwrapAttributes}'s `||`
   * form: callers expect `null`/empty attributes to pass through untouched.
   */
  async postAttributes<TResponse>(
    endpoint: string,
    payload: Record<string, unknown>,
  ): Promise<TResponse> {
    const response = await this.http.post(endpoint, payload);
    return (response.data?.data?.attributes ??
      response.data?.data) as TResponse;
  }
}
