import type {
  UserSetupResult,
  UserSetupService,
} from '@api/collections/users/services/user-setup.service';
import type { UsersService } from '@api/collections/users/services/users.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import type { SignupPrefillWorkflowService } from '@api/services/signup-prefill/signup-prefill-workflow.service';
import { isSelfHostedDeployment } from '@genfeedai/config';
import type { LoggerService } from '@libs/logger/logger.service';
import * as Sentry from '@sentry/nestjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { UserProvisioningListener } from './user-provisioning.listener';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isSelfHostedDeployment: vi.fn(() => false),
}));

vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: vi.fn(),
}));

function buildSetupResult(): UserSetupResult {
  return {
    brand: { id: 'b_1' },
    organization: { id: 'o_1', label: 'Acme Studio' },
  } as unknown as UserSetupResult;
}

/**
 * Microtask turns yielded before asserting that the listener finished. With every
 * collaborator mocked the provisioning chain is pure microtask work — no timers,
 * no I/O — so a fixed drain is deterministic where a wall-clock race is not: the
 * assertion never consults the clock, and a busy CI runner can never report a
 * healthy listener as blocked. Sized far above the handful of turns the chain
 * actually needs so that adding an awaited step does not silently re-flake it.
 */
const MICROTASK_DRAIN_TURNS = 50;

/**
 * Yield the microtask queue a bounded number of times. Bounded by construction:
 * if the listener ever starts awaiting the background enqueue, this returns
 * anyway and the caller's assertion fails immediately instead of hanging.
 */
async function drainMicrotasks(): Promise<void> {
  for (let turn = 0; turn < MICROTASK_DRAIN_TURNS; turn += 1) {
    await Promise.resolve();
  }
}

describe('UserProvisioningListener', () => {
  let userSetupService: { initializeUserResources: ReturnType<typeof vi.fn> };
  let lifecycleEmailService: {
    scheduleSignupLifecycle: ReturnType<typeof vi.fn>;
  };
  let signupPrefillQueueService: {
    enqueuePrefill: ReturnType<typeof vi.fn>;
  };
  let notificationsService: {
    dispatch: ReturnType<typeof vi.fn>;
  };
  let usersService: {
    findSignupNetwork: ReturnType<typeof vi.fn>;
    promoteFirstAccountToSuperAdmin: ReturnType<typeof vi.fn>;
  };
  let logger: {
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
  let listener: UserProvisioningListener;

  beforeEach(() => {
    userSetupService = {
      initializeUserResources: vi.fn().mockResolvedValue(buildSetupResult()),
    };
    lifecycleEmailService = {
      scheduleSignupLifecycle: vi.fn().mockResolvedValue(undefined),
    };
    signupPrefillQueueService = {
      enqueuePrefill: vi.fn().mockResolvedValue(undefined),
    };
    notificationsService = {
      dispatch: vi.fn().mockResolvedValue(undefined),
    };
    usersService = {
      findSignupNetwork: vi.fn().mockResolvedValue(null),
      promoteFirstAccountToSuperAdmin: vi.fn().mockResolvedValue(true),
    };
    logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };

    listener = new UserProvisioningListener(
      userSetupService as unknown as UserSetupService,
      lifecycleEmailService as unknown as LifecycleEmailService,
      signupPrefillQueueService as unknown as SignupPrefillWorkflowService,
      notificationsService as unknown as ActivityRecorderService,
      logger as unknown as LoggerService,
      usersService as unknown as UsersService,
    );
  });

  it('provisions resources for the newly created user', async () => {
    await listener.handleUserCreated({
      email: 'new@genfeed.ai',
      userId: 'u_1',
    });

    expect(userSetupService.initializeUserResources).toHaveBeenCalledWith(
      'u_1',
      undefined,
      { email: 'new@genfeed.ai' },
    );
    expect(lifecycleEmailService.scheduleSignupLifecycle).toHaveBeenCalledWith(
      'u_1',
    );
    expect(logger.log).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(notificationsService.dispatch).toHaveBeenCalledTimes(1),
    );
    expect(notificationsService.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          expect.objectContaining({
            message: expect.objectContaining({
              action: 'user_notification',
              payload: expect.objectContaining({
                email: 'new@genfeed.ai',
                id: 'u_1',
              }),
            }),
          }),
        ],
      }),
    );
  });

  it('never promotes an account on Genfeed Cloud', async () => {
    await listener.handleUserCreated({ email: 'a@example.com', userId: 'u_1' });

    expect(usersService.promoteFirstAccountToSuperAdmin).not.toHaveBeenCalled();
  });

  it('offers the new account for superadmin on a self-hosted install', async () => {
    vi.mocked(isSelfHostedDeployment).mockReturnValueOnce(true);

    await listener.handleUserCreated({ email: 'a@example.com', userId: 'u_1' });

    expect(usersService.promoteFirstAccountToSuperAdmin).toHaveBeenCalledWith(
      'u_1',
    );
  });

  it('still provisions the account when the superadmin step fails', async () => {
    vi.mocked(isSelfHostedDeployment).mockReturnValueOnce(true);
    usersService.promoteFirstAccountToSuperAdmin.mockRejectedValueOnce(
      new Error('db down'),
    );

    await listener.handleUserCreated({ email: 'a@example.com', userId: 'u_1' });

    expect(userSetupService.initializeUserResources).toHaveBeenCalledOnce();
  });

  it('puts the provider name, picture and workspace name in the operator alert', async () => {
    await listener.handleUserCreated({
      avatar: 'https://lh3.googleusercontent.com/a/photo',
      email: 'new@genfeed.ai',
      name: 'Jane Doe',
      userId: 'u_1',
    });

    await vi.waitFor(() =>
      expect(notificationsService.dispatch).toHaveBeenCalledTimes(1),
    );
    const dispatched = notificationsService.dispatch.mock.calls[0][0];
    expect(dispatched.messages[0].message.payload).toEqual({
      avatar: 'https://lh3.googleusercontent.com/a/photo',
      email: 'new@genfeed.ai',
      id: 'u_1',
      name: 'Jane Doe',
      organizationLabel: 'Acme Studio',
    });
  });

  it('leaves a non-https picture out of the operator alert', async () => {
    await listener.handleUserCreated({
      avatar: 'http://example.com/a.png',
      email: 'new@genfeed.ai',
      userId: 'u_1',
    });

    await vi.waitFor(() =>
      expect(notificationsService.dispatch).toHaveBeenCalledTimes(1),
    );
    const dispatched = notificationsService.dispatch.mock.calls[0][0];
    expect(dispatched.messages[0].message.payload.avatar).toBeUndefined();
  });

  it('leaves a picture without a host out of the operator alert', async () => {
    await listener.handleUserCreated({
      avatar: 'https://',
      email: 'new@genfeed.ai',
      userId: 'u_1',
    });

    await vi.waitFor(() =>
      expect(notificationsService.dispatch).toHaveBeenCalledTimes(1),
    );
    const dispatched = notificationsService.dispatch.mock.calls[0][0];
    expect(dispatched.messages[0].message.payload.avatar).toBeUndefined();
  });

  it('schedules the background brand prefill with the signup email', async () => {
    await listener.handleUserCreated({
      email: 'vincent@acme.com',
      userId: 'u_1',
    });

    expect(signupPrefillQueueService.enqueuePrefill).toHaveBeenCalledWith({
      brandId: 'b_1',
      email: 'vincent@acme.com',
      organizationId: 'o_1',
      userId: 'u_1',
    });
  });

  it('omits the email when the signup carried none', async () => {
    await listener.handleUserCreated({ email: null, userId: 'u_1' });

    expect(signupPrefillQueueService.enqueuePrefill).toHaveBeenCalledWith({
      brandId: 'b_1',
      email: undefined,
      organizationId: 'o_1',
      userId: 'u_1',
    });
  });

  it('does not throw when provisioning fails — logs for ops instead', async () => {
    userSetupService.initializeUserResources.mockRejectedValue(
      new Error('db down'),
    );

    await expect(
      listener.handleUserCreated({ email: null, userId: 'u_2' }),
    ).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.log).not.toHaveBeenCalled();
    expect(signupPrefillQueueService.enqueuePrefill).not.toHaveBeenCalled();
  });

  it('does not fail provisioning when lifecycle email scheduling fails', async () => {
    lifecycleEmailService.scheduleSignupLifecycle.mockRejectedValue(
      new Error('queue down'),
    );

    await expect(
      listener.handleUserCreated({
        email: 'new@genfeed.ai',
        userId: 'u_3',
      }),
    ).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('does not fail provisioning when the prefill queue is unavailable', async () => {
    signupPrefillQueueService.enqueuePrefill.mockRejectedValue(
      new Error('redis down'),
    );

    await expect(
      listener.handleUserCreated({
        email: 'new@genfeed.ai',
        userId: 'u_4',
      }),
    ).resolves.toBeUndefined();

    await vi.waitFor(() => expect(logger.warn).toHaveBeenCalledTimes(1));
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('does not wait for a stalled prefill enqueue', async () => {
    signupPrefillQueueService.enqueuePrefill.mockReturnValue(
      new Promise<void>(() => undefined),
    );

    let outcome: 'blocked on enqueue' | 'provisioned' = 'blocked on enqueue';
    const handled = listener
      .handleUserCreated({
        email: 'new@genfeed.ai',
        userId: 'u_5',
      })
      .then(() => {
        outcome = 'provisioned';
      });

    await drainMicrotasks();

    // The stall path was genuinely exercised, and the listener settled anyway.
    expect(signupPrefillQueueService.enqueuePrefill).toHaveBeenCalledTimes(1);
    expect(outcome).toBe('provisioned');
    await handled;
  });

  describe('operator signup notification (genfeedai/genfeed.ai#4969)', () => {
    it('notifies the operator exactly once for a newly provisioned user', async () => {
      await listener.handleUserCreated({
        email: 'vincent@genfeed.ai',
        userId: 'u_6',
      });

      await vi.waitFor(() =>
        expect(notificationsService.dispatch).toHaveBeenCalledTimes(1),
      );
      expect(notificationsService.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: [
            expect.objectContaining({
              message: expect.objectContaining({
                action: 'user_notification',
                payload: expect.objectContaining({
                  email: 'vincent@genfeed.ai',
                  id: 'u_6',
                }),
              }),
            }),
          ],
        }),
      );
    });

    it('puts the signup city, region and country in the operator alert', async () => {
      usersService.findSignupNetwork.mockResolvedValue({
        id: 'u_10',
        ipAddress: '203.0.113.9',
        location: { city: 'Lisbon', country: 'Portugal', region: 'Lisbon' },
      });

      await listener.handleUserCreated({
        email: 'new@genfeed.ai',
        userId: 'u_10',
      });

      await vi.waitFor(() =>
        expect(notificationsService.dispatch).toHaveBeenCalledTimes(1),
      );
      expect(usersService.findSignupNetwork).toHaveBeenCalledWith('u_10');
      const payload =
        notificationsService.dispatch.mock.calls[0][0].messages[0].message
          .payload;
      expect(payload.location).toBe('Lisbon, Portugal');
    });

    it('still sends the alert without a location when the lookup fails', async () => {
      usersService.findSignupNetwork.mockRejectedValue(new Error('no mmdb'));

      await listener.handleUserCreated({
        email: 'new@genfeed.ai',
        userId: 'u_11',
      });

      await vi.waitFor(() =>
        expect(notificationsService.dispatch).toHaveBeenCalledTimes(1),
      );
      const payload =
        notificationsService.dispatch.mock.calls[0][0].messages[0].message
          .payload;
      expect(payload.location).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('is skipped when the handler never provisions a user (replay-safe: no separate debounce needed)', async () => {
      userSetupService.initializeUserResources.mockRejectedValueOnce(
        new Error('db down'),
      );

      await listener.handleUserCreated({ email: null, userId: 'u_7' });

      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('does not fail provisioning when the operator notifier fails, and reports it to Sentry', async () => {
      notificationsService.dispatch.mockRejectedValue(
        new Error('redis publish failed'),
      );

      await expect(
        listener.handleUserCreated({
          email: 'new@genfeed.ai',
          userId: 'u_8',
        }),
      ).resolves.toBeUndefined();

      await vi.waitFor(() =>
        expect(notificationsService.dispatch).toHaveBeenCalledTimes(1),
      );
      await vi.waitFor(() => expect(logger.error).toHaveBeenCalledTimes(1));
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('operator signup alert failed'),
        expect.objectContaining({ userId: 'u_8' }),
      );
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    });

    it('does not wait for a stalled operator notification (genfeedai/genfeed.ai#5313)', async () => {
      notificationsService.dispatch.mockReturnValue(
        new Promise<void>(() => undefined),
      );

      let outcome: 'blocked on notify' | 'provisioned' = 'blocked on notify';
      const handled = listener
        .handleUserCreated({
          email: 'new@genfeed.ai',
          userId: 'u_9',
        })
        .then(() => {
          outcome = 'provisioned';
        });

      await drainMicrotasks();

      // The stall path was genuinely exercised, and the listener settled anyway.
      await vi.waitFor(() =>
        expect(notificationsService.dispatch).toHaveBeenCalledTimes(1),
      );
      expect(outcome).toBe('provisioned');
      await handled;
    });
  });
});
