import {
  PUBLISHING_PAYMENT_REQUIRED_CODE,
  publishingPaymentMessage,
  publishingPaymentUrl,
} from '@genfeedai/contracts/api-types/contracts/publishing-payment.contract';
import type { X_POSTING_INSUFFICIENT_CREDITS_CODE } from '@genfeedai/contracts/api-types/contracts/x-posting-billing.contract';
import { formatTierLabel } from '@genfeedai/pricing';
import { HttpException, HttpStatus } from '@nestjs/common';

type BusinessErrorDetails = Record<string, unknown>;
type PlanLimitResource = 'brands' | 'channels' | 'organizations' | 'seats';

interface PlanLimitExceededOptions {
  currentCount: number;
  /** Genfeed set this limit for one organization, so no plan lifts it. */
  isException?: boolean;
  limit: number;
  resource: PlanLimitResource;
  upgradeTier: string | null;
}

const PLAN_LIMIT_RESOURCE_LABELS: Record<
  PlanLimitResource,
  { plural: string; singular: string }
> = {
  brands: { plural: 'brand kits', singular: 'brand kit' },
  channels: {
    plural: 'connected channels',
    singular: 'connected channel',
  },
  organizations: {
    plural: 'organizations',
    singular: 'organization',
  },
  seats: { plural: 'team seats', singular: 'team seat' },
};

export class BusinessLogicException extends HttpException {
  constructor(
    message: string,
    details?: BusinessErrorDetails,
    public readonly errorCode: string = 'BUSINESS_LOGIC_ERROR',
  ) {
    super(
      {
        code: errorCode,
        detail: message,
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        timestamp: new Date().toISOString(),
        title: 'Business Logic Error',
        ...(details && { meta: details }),
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
    this.name = 'BusinessLogicException';
    // Give `Error.message` the human-readable detail (HttpException otherwise
    // derives a generic "Business Logic Exception" from the class name). This
    // keeps logs meaningful and lets `expect(...).toThrow('<detail>')` work,
    // without adding a `message` key to the serialized response body.
    this.message = message;
  }
}

export class InsufficientCreditsException extends BusinessLogicException {
  constructor(
    public readonly required: number,
    public readonly available: number,
  ) {
    super(
      `Insufficient credits: ${required} required, ${available} available`,
      { available, required },
      'INSUFFICIENT_CREDITS',
    );
  }
}

/**
 * A credit hold that is no longer RESERVED — released or expired — and so can
 * never be settled.
 *
 * Callers must match on this class (or its `RESERVATION_NOT_SETTLEABLE` code),
 * not a substring of `error.message`: several reservation failures share
 * similar copy, and the HTTP body still carries the reason as `detail`.
 */
export class UnsettleableReservationException extends BusinessLogicException {
  constructor(status: string) {
    super(
      `Reservation ${status} cannot be settled`,
      { status },
      'RESERVATION_NOT_SETTLEABLE',
    );
  }
}

/**
 * The run's funding no longer admits new work: dispatch was closed, the plan is
 * not funded, or it expired. Retrying the same run cannot change the answer.
 */
export class WorkflowFundingAdmissionClosedException extends BusinessLogicException {
  constructor(detail = 'Workflow funding admission is closed') {
    super(detail, undefined, 'WORKFLOW_FUNDING_ADMISSION_CLOSED');
  }
}

export class CreditGrantBillingAccountMismatchException extends BusinessLogicException {
  constructor(
    expectedBillingAccountId: string,
    resolvedBillingAccountId: string,
  ) {
    super(
      'Credit grant aborted: the organization billing account changed',
      { expectedBillingAccountId, resolvedBillingAccountId },
      'CREDIT_GRANT_BILLING_ACCOUNT_MISMATCH',
    );
  }
}

export class CreditResetSupersededException extends BusinessLogicException {
  constructor(expectedResetId: string) {
    super(
      'Credit reset skipped: a newer reset already replaced the plan usage',
      { expectedResetId },
      'CREDIT_RESET_SUPERSEDED',
    );
  }
}

export class PlanLimitExceededException extends HttpException {
  constructor(options: PlanLimitExceededOptions) {
    const resourceLabel = PLAN_LIMIT_RESOURCE_LABELS[options.resource];
    const label =
      options.limit === 1 ? resourceLabel.singular : resourceLabel.plural;
    const tierLabel = formatTierLabel(options.upgradeTier, 'a higher plan');

    super(
      {
        code: 'PLAN_LIMIT_EXCEEDED',
        detail: options.isException
          ? `This organization is limited to ${options.limit} ${label}. Contact support to raise the limit.`
          : `Your current plan includes ${options.limit} ${label}. Upgrade to ${tierLabel} to add more.`,
        meta: {
          currentCount: options.currentCount,
          limit: options.limit,
          resource: options.resource,
          upgradeTier: options.upgradeTier,
        },
        status: HttpStatus.FORBIDDEN,
        timestamp: new Date().toISOString(),
        title: 'Plan limit reached',
      },
      HttpStatus.FORBIDDEN,
    );
    this.name = 'PlanLimitExceededException';
  }
}

/**
 * Publishing or scheduling to X was refused because the organization cannot pay
 * for it: it never paid, or its wallet cannot cover the post. Answers
 * 402 so a script sees the refusal when it asks, not a 200 followed by a failed
 * post. `code` names the reason and `meta.upgradeUrl` is the page that fixes it.
 */
export class XPostingBillingException extends HttpException {
  constructor(refusal: {
    available?: number;
    code: typeof X_POSTING_INSUFFICIENT_CREDITS_CODE;
    cost?: number;
    message: string;
    upgradeUrl: string;
  }) {
    super(
      {
        code: refusal.code,
        detail: refusal.message,
        meta: {
          ...(refusal.available !== undefined && {
            availableCredits: refusal.available,
          }),
          ...(refusal.cost !== undefined && { requiredCredits: refusal.cost }),
          upgradeUrl: refusal.upgradeUrl,
        },
        status: HttpStatus.PAYMENT_REQUIRED,
        timestamp: new Date().toISOString(),
        title: 'Posting to X needs credits',
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
    this.name = 'XPostingBillingException';
    this.message = refusal.message;
  }
}

/**
 * An organization that never paid tried to schedule or publish. Cloud has no
 * free tier: the first payment, a plan or a credit pack, unlocks publishing.
 */
export class PublishingPaymentRequiredException extends HttpException {
  readonly upgradeUrl: string;

  constructor(organizationSlug: string) {
    const upgradeUrl = publishingPaymentUrl(organizationSlug);
    const message = publishingPaymentMessage(upgradeUrl);
    super(
      {
        code: PUBLISHING_PAYMENT_REQUIRED_CODE,
        detail: message,
        meta: { upgradeUrl },
        status: HttpStatus.PAYMENT_REQUIRED,
        timestamp: new Date().toISOString(),
        title: 'Publishing needs a plan or credits',
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
    this.name = 'PublishingPaymentRequiredException';
    this.upgradeUrl = upgradeUrl;
    this.message = message;
  }
}

export class InvalidOperationException extends BusinessLogicException {
  constructor(operation: string, reason: string) {
    super(
      `Invalid operation: ${operation} - ${reason}`,
      { operation, reason },
      'INVALID_OPERATION',
    );
  }
}

export class ResourceNotReadyException extends BusinessLogicException {
  constructor(resource: string, currentState: string, requiredState: string) {
    super(
      `Resource ${resource} is not ready: current state is ${currentState}, required state is ${requiredState}`,
      { currentState, requiredState, resource },
      'RESOURCE_NOT_READY',
    );
  }
}
