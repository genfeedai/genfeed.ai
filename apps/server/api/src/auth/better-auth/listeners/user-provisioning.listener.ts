import type { UserSetupResult } from '@api/collections/users/services/user-setup.service';
import { UserSetupService } from '@api/collections/users/services/user-setup.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { formatSignupLocation } from '@api/collections/users/utils/signup-location-label.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import { SignupPrefillWorkflowService } from '@api/services/signup-prefill/signup-prefill-workflow.service';
import { isSelfHostedDeployment } from '@genfeedai/config';
import { ACCOUNT_CREATED_EVENT } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import * as Sentry from '@sentry/nestjs';
import { BETTER_AUTH_USER_CREATED_EVENT } from '../better-auth.constants';
import type { IBetterAuthUserCreatedEvent } from '../better-auth.types';

/** The card thumbnail must be a public https URL Discord can fetch. */
function readHttpsUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value).protocol === 'https:' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Provisions a newly created Better Auth user — organization, settings, brand,
 * member and credit balance — by reusing the idempotent
 * {@link UserSetupService.initializeUserResources} chain (the same one the legacy auth provider
 * `user.created` webhook drove). First-party replacement for that webhook
 * (epic #735, Phase 4).
 *
 * Driven by `BetterAuthModule`'s `onUserCreated` callback via
 * `eventEmitter.emitAsync`, so the `user.create.after` hook awaits this handler:
 * a brand-new user is fully set up before their first request, while a returning
 * (magic-link-preserved) user keeps their existing resources because every step
 * is get-or-create.
 */
@Traced()
@Injectable()
export class UserProvisioningListener {
  private readonly context = 'UserProvisioningListener';

  constructor(
    private readonly userSetupService: UserSetupService,
    private readonly lifecycleEmailService: LifecycleEmailService,
    private readonly signupPrefillWorkflowService: SignupPrefillWorkflowService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
    private readonly usersService: UsersService,
    private readonly funnel: ServerFunnelCaptureService,
  ) {}

  @OnEvent(BETTER_AUTH_USER_CREATED_EVENT)
  async handleUserCreated(event: IBetterAuthUserCreatedEvent): Promise<void> {
    await this.promoteFirstSelfHostedAccount(event.userId);
    try {
      const setupResult = await this.userSetupService.initializeUserResources(
        event.userId,
        undefined,
        { email: event.email },
      );
      this.logger.log(
        `Provisioned resources for Better Auth user ${event.userId}`,
        this.context,
      );
      await this.scheduleLifecycleEmails(event.userId);
      this.scheduleBrandPrefill(event, setupResult);
      this.notifyOperatorOfNewUser(event, setupResult);
      this.reportNewAccount(event.userId, setupResult);
    } catch (error: unknown) {
      // Never fail sign-in on a provisioning hiccup — initializeUserResources is
      // idempotent, so a later request can complete it. Log loudly for ops.
      this.logger.error(
        `Failed to provision Better Auth user ${event.userId}`,
        {
          error: (error as Error)?.message,
          stack: (error as Error)?.stack,
        },
      );
    }
  }

  /**
   * The first account on a self-hosted install becomes its platform
   * superadmin, which is what lets that install's operator connect an agent to
   * the admin MCP endpoint. Cloud never does this. A failure is logged and
   * never blocks sign-in; the documented manual database command remains.
   */
  private async promoteFirstSelfHostedAccount(userId: string): Promise<void> {
    if (!isSelfHostedDeployment()) {
      return;
    }
    try {
      if (await this.usersService.promoteFirstAccountToSuperAdmin(userId)) {
        this.logger.log(
          `First self-hosted account ${userId} is now the platform superadmin`,
          this.context,
        );
      }
    } catch (error: unknown) {
      this.logger.warn(`${this.context} superadmin bootstrap skipped`, {
        error: error instanceof Error ? error.message : error,
        userId,
      });
    }
  }

  /**
   * Hand the freshly created placeholder brand to the background prefill job so
   * the brand carries a real voice, strategy and harness profile before the user
   * writes their first prompt. Best-effort by design — a queue outage must not
   * take sign-in with it, and the job is idempotent on the brand id.
   */
  private scheduleBrandPrefill(
    event: IBetterAuthUserCreatedEvent,
    setupResult: UserSetupResult,
  ): void {
    const brandId = setupResult.brand?.id;
    const organizationId = setupResult.organization?.id;

    if (!brandId || !organizationId) {
      return;
    }

    void this.signupPrefillWorkflowService
      .enqueuePrefill({
        brandId: String(brandId),
        email: event.email ?? undefined,
        organizationId: String(organizationId),
        userId: event.userId,
      })
      .catch((error: unknown) => {
        this.logger.warn(`${this.context} brand prefill scheduling skipped`, {
          error: error instanceof Error ? error.message : error,
          userId: event.userId,
        });
      });
  }

  /** Runs once per created account, see {@link notifyOperatorOfNewUser}. */
  private reportNewAccount(userId: string, setupResult: UserSetupResult): void {
    const organizationId = setupResult.organization?.id;
    void this.funnel.capture({
      distinctId: userId,
      event: ACCOUNT_CREATED_EVENT,
      ...(organizationId ? { organizationId: String(organizationId) } : {}),
    });
  }

  private async scheduleLifecycleEmails(userId: string): Promise<void> {
    try {
      await this.lifecycleEmailService.scheduleSignupLifecycle(userId);
    } catch (error: unknown) {
      this.logger.warn(`${this.context} lifecycle email scheduling skipped`, {
        error: error instanceof Error ? error.message : error,
        userId,
      });
    }
  }

  /**
   * Operator Discord alert for every new signup (genfeedai/genfeed.ai#4969).
   * `handleUserCreated` only runs from Better Auth's `user.create.after` hook
   * (or the checkout handler's one-time emit for a checkout-first account),
   * so this fires exactly once per created user — no separate debounce is
   * needed. Fire-and-forget by design, matching {@link scheduleBrandPrefill}:
   * a slow or failing notification transport must never delay or fail
   * sign-in, which has already committed above.
   */
  private notifyOperatorOfNewUser(
    event: IBetterAuthUserCreatedEvent,
    setupResult: UserSetupResult,
  ): void {
    void this.findSignupLocation(event.userId)
      .then((location) =>
        this.activityRecorder.dispatch({
          deduplicationKey: `message.user-created/${event.userId}`,
          messages: [
            {
              destination: null,
              message: {
                action: 'user_notification',
                payload: {
                  avatar: readHttpsUrl(event.avatar),
                  email: event.email ?? undefined,
                  id: event.userId,
                  location,
                  name: event.name || undefined,
                  organizationLabel:
                    setupResult.organization?.label || undefined,
                },
                type: 'discord',
              },
            },
          ],
          organizationId: null,
          source: { id: event.userId, type: 'user' },
          topic: 'operator.alerts',
        }),
      )
      .catch((error: unknown) => {
        this.logger.error(`${this.context} operator signup alert failed`, {
          error: error instanceof Error ? error.message : error,
          userId: event.userId,
        });
        Sentry.captureException(error, {
          extra: { userId: event.userId },
        });
      });
  }

  /**
   * "City, Region, Country" of the signup IP Better Auth stored before this
   * hook ran, or undefined for an account without one (checkout-first,
   * admin-created) or an address the offline database does not cover. A lookup
   * failure must never hold back the alert itself.
   */
  private async findSignupLocation(
    userId: string,
  ): Promise<string | undefined> {
    try {
      const network = await this.usersService.findSignupNetwork(userId);
      return formatSignupLocation(network?.location) ?? undefined;
    } catch (error: unknown) {
      this.logger.warn(`${this.context} signup location unavailable`, {
        error: error instanceof Error ? error.message : error,
        userId,
      });
      return undefined;
    }
  }
}
