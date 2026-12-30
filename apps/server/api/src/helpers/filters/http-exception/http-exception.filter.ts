import {
  readHeldRelease,
  readReleaseOutcome,
} from '@api/collections/posts/services/post-schedule-refusal.util';
import { PublishingPaymentRequiredException } from '@api/exceptions/business-logic.exception';
import { BrandedGenerationBlockedException } from '@api/helpers/exceptions/branded-generation-blocked/branded-generation-blocked.exception';
import { PersistedVideoGenerationException } from '@api/helpers/exceptions/persisted-video-generation/persisted-video-generation.exception';
import { ResearchScanLimitReachedException } from '@api/helpers/exceptions/research-scan-limit/research-scan-limit.exception';
import { WorkflowMissingInputException } from '@api/helpers/exceptions/workflow-missing-input/workflow-missing-input.exception';
import { AllExceptionFilter } from '@api/helpers/filters/all-exception/all-exception.filter';
import { redactSensitiveString } from '@genfeedai/helpers/security/redact-sensitive-value.helper';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { recordWideEventError } from '@libs/logger/wide-event/wide-event.context';
import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { Request as ExpressRequest } from 'express';

interface ValidatorFieldError {
  field: string;
  message: string;
}

function constraintMessage(constraints: unknown): string | undefined {
  if (!isRecord(constraints)) return undefined;
  const messages = Object.values(constraints).filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  return messages.length > 0 ? messages.join('; ') : undefined;
}

/**
 * Field errors from the shared REST `ValidationPipe` (`property` +
 * `constraints`) or from `ErrorResponse.validationFailed` (`field` +
 * `message`). String-only `errors` arrays stay on the generic JSON:API path.
 */
function readValidatorFieldErrors(
  response: Record<string, unknown>,
): ValidatorFieldError[] {
  const errors: ValidatorFieldError[] = [];
  const declared = response.validationErrors;
  if (Array.isArray(declared)) {
    for (const item of declared) {
      if (
        isRecord(item) &&
        typeof item.field === 'string' &&
        typeof item.message === 'string'
      ) {
        errors.push({ field: item.field, message: item.message });
      }
    }
  }

  const pipeErrors = response.errors;
  if (Array.isArray(pipeErrors)) {
    for (const item of pipeErrors) {
      if (!isRecord(item) || typeof item.property !== 'string') continue;
      const message = constraintMessage(item.constraints);
      if (message) {
        errors.push({ field: item.property, message });
      }
    }
  }

  return errors;
}

const CHECKOUT_PATH = /\/services\/stripe\/(?:credits\/)?checkout\/?$/;

/**
 * Our own pages build every checkout request, so one refused for its content
 * is our bug and a lost sale. A signed-out caller, a member who may not pay
 * and a rate limit are answers we mean to give.
 */
const CHECKOUT_FAULT_STATUSES: ReadonlySet<number> = new Set([
  HttpStatus.BAD_REQUEST,
  HttpStatus.NOT_FOUND,
  HttpStatus.CONFLICT,
  HttpStatus.UNPROCESSABLE_ENTITY,
]);

@Catch(HttpException)
export class HttpExceptionFilter extends AllExceptionFilter {
  public catch(exception: HttpException, host: ArgumentsHost) {
    if (this.catchOAuthEndpointFailure(exception, host)) {
      return;
    }

    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest<ExpressRequest>();
    const status: HttpStatus = exception.getStatus();
    const response: unknown = exception.getResponse();

    // Extract error information from custom exceptions or default HttpException
    let title = 'HTTP Exception';
    let detail = 'An error occurred';
    let source: Record<string, unknown> | undefined;
    let fieldErrors: ValidatorFieldError[] = [];
    // Stable, non-generic code (e.g. `BrandScrapeErrorCode`) an exception
    // author attached to its response body. Falls back to the HTTP status
    // string below so every error stays JSON:API-shaped (#5080).
    let code: string | undefined;

    if (response && typeof response === 'object' && response !== null) {
      const responseObj = response as Record<string, unknown>;
      title =
        (responseObj.title as string) ||
        (responseObj.error as string) ||
        exception.name ||
        title;
      const responseMessage = Array.isArray(responseObj.message)
        ? responseObj.message
            .filter((value): value is string => typeof value === 'string')
            .join('; ')
        : responseObj.message;
      detail =
        (responseObj.detail as string) ||
        (typeof responseMessage === 'string' ? responseMessage : '') ||
        detail;
      source = responseObj.source as Record<string, unknown> | undefined;
      fieldErrors = readValidatorFieldErrors(responseObj);
      code =
        typeof responseObj.code === 'string' ? responseObj.code : undefined;
    } else if (typeof response === 'string') {
      detail = response;
    }

    // 4xx are expected client/bot traffic (bad input, 404 probes such as
    // /favicon.ico): they ride on the wide event as a client error and never
    // page Sentry — mirrors AllExceptionFilter's 4xx handling. A refused
    // checkout is the exception.
    recordWideEventError(exception, { code, message: detail, status });
    if (status >= 500 && this.SENTRY_ENVIRONMENT !== 'development') {
      this.captureServerError(exception);
    } else if (
      this.SENTRY_ENVIRONMENT !== 'development' &&
      CHECKOUT_FAULT_STATUSES.has(status) &&
      CHECKOUT_PATH.test(req.path)
    ) {
      const fields = fieldErrors.map(({ field }) => field).sort();
      Sentry.captureException(exception, {
        extra: { detail: redactSensitiveString(detail), fieldErrors },
        fingerprint: ['checkout-refused', String(status), ...fields],
        tags: { flow: 'checkout' },
      });
    }

    const outcome = readReleaseOutcome(exception);
    if (!outcome && fieldErrors.length > 0) {
      res.status(status).json({
        errors: fieldErrors.map((fieldError, index) => ({
          ...(index === 0 &&
          exception instanceof PersistedVideoGenerationException
            ? {
                meta: {
                  persistedVideoIngredientIds: [
                    ...exception.persistedVideoIngredientIds,
                  ],
                },
              }
            : {}),
          code: String(status),
          detail: fieldError.message,
          source: { pointer: `/${fieldError.field}` },
          status: String(status),
          title: 'Validation failed',
        })),
      });
      return;
    }

    this.writeJsonApiError(res, {
      refusedTargets: this.scheduleRefusals(exception),
      approvedTargetIds: outcome?.approved.map((target) => target.id),
      brandedGenerationReceiptId:
        exception instanceof BrandedGenerationBlockedException
          ? exception.brandedGenerationReceiptId
          : undefined,
      code,
      detail: outcome?.message ?? detail,
      heldRelease: readHeldRelease(exception),
      missingInputs:
        exception instanceof WorkflowMissingInputException
          ? exception.missingInputs
          : undefined,
      persistedVideoIngredientIds:
        exception instanceof PersistedVideoGenerationException
          ? exception.persistedVideoIngredientIds
          : undefined,
      pointer: redactSensitiveString(req.originalUrl),
      scanLimit:
        exception instanceof ResearchScanLimitReachedException
          ? exception.meta
          : undefined,
      source,
      status,
      title,
      upgradeUrl:
        exception instanceof PublishingPaymentRequiredException
          ? exception.upgradeUrl
          : undefined,
    });
  }
}
