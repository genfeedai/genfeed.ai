import { UserProvisioningListener } from '@api/auth/better-auth/listeners/user-provisioning.listener';
import {
  createUserSetupWorld,
  type UserSetupWorld,
} from '@api/collections/users/services/user-setup.world.testing';
import { UsersService } from '@api/collections/users/services/users.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import type { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import type { SignupPrefillWorkflowService } from '@api/services/signup-prefill/signup-prefill-workflow.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { PlatformRole } from '@genfeedai/prisma';

vi.unmock('@genfeedai/prisma');

const outside = vi.hoisted(() => ({
  isSelfHosted: false,
  /** Errors reported to Sentry. */
  captured: [] as unknown[],
  /** The offline IP database. */
  lookupSignupIpLocation: async (_ip: string): Promise<unknown> => null,
}));

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isSelfHostedDeployment: () => outside.isSelfHosted,
}));
vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: (error: unknown) => outside.captured.push(error),
}));
vi.mock('@api/collections/users/utils/signup-ip-location.util', () => ({
  lookupSignupIpLocation: (ip: string) => outside.lookupSignupIpLocation(ip),
}));

const stalled = () => new Promise<void>(() => {});

/** UsersService takes one advisory lock the sign-up tables do not know. */
function withAdvisoryLocks(prisma: PrismaService): PrismaService {
  return new Proxy(prisma, {
    get: (target, name) => {
      if (name === '$executeRaw') return async () => 0;
      if (name !== '$transaction') return Reflect.get(target, name);
      return (work: (tx: PrismaService) => Promise<unknown>) =>
        target.$transaction((tx) =>
          work(withAdvisoryLocks(tx as PrismaService)),
        );
    },
  });
}

function createWorld() {
  const setup: UserSetupWorld = createUserSetupWorld();
  /** What reached the lifecycle mail queue, the prefill queue and the outbox. */
  const lifecycle: string[] = [];
  const prefills: Row[] = [];
  const alerts: Row[] = [];
  const events: Row[] = [];
  const queues = {
    lifecycle: async (userId: string) => {
      lifecycle.push(userId);
    },
    prefill: async (job: Row) => {
      prefills.push(job);
    },
    alert: async (message: Row) => {
      alerts.push(message);
    },
  };
  const listener = new UserProvisioningListener(
    setup.service,
    {
      scheduleSignupLifecycle: (userId: string) => queues.lifecycle(userId),
    } as unknown as LifecycleEmailService,
    {
      enqueuePrefill: (job: Row) => queues.prefill(job),
    } as unknown as SignupPrefillWorkflowService,
    {
      dispatch: (message: Row) => queues.alert(message),
    } as unknown as ActivityRecorderService,
    setup.logger,
    new UsersService(withAdvisoryLocks(setup.prisma), setup.logger),
    {
      capture: async (event: Row) => {
        events.push(event);
      },
    } as unknown as ServerFunnelCaptureService,
  );
  const addUser = (id: string, fields: Row = {}) =>
    setup.seed('user', {
      email: `${id}@example.com`,
      id,
      platformRole: 'USER',
      ...fields,
    });
  return {
    ...setup,
    addUser,
    alerts,
    events,
    lifecycle,
    listener,
    prefills,
    queues,
  };
}

type AlertPayload = Record<string, unknown>;

describe('UserProvisioningListener', () => {
  let t: ReturnType<typeof createWorld>;

  beforeEach(() => {
    outside.isSelfHosted = false;
    outside.captured.length = 0;
    outside.lookupSignupIpLocation = async () => null;
    t = createWorld();
    t.addUser('u_1');
  });

  const signUp = (fields: Record<string, unknown> = {}) =>
    t.listener.handleUserCreated({
      email: 'vincent@acme.com',
      userId: 'u_1',
      ...fields,
    });

  /** The alert goes out after sign-in has returned. */
  const alertPayload = async (): Promise<AlertPayload> => {
    await vi.waitFor(() => expect(t.alerts).toHaveLength(1));
    const [{ messages }] = t.alerts as unknown as {
      messages: { message: { payload: AlertPayload } }[];
    }[];
    return messages[0].message.payload;
  };

  it('gives the new user an organization, a brand and a membership', async () => {
    await signUp();

    const [organization] = t.rows('organization');
    expect(t.rows('organization')).toHaveLength(1);
    expect(organization.userId).toBe('u_1');
    expect(t.rows('brand')).toEqual([
      expect.objectContaining({ organizationId: organization.id }),
    ]);
    expect(t.rows('member')).toEqual([
      expect.objectContaining({
        organizationId: organization.id,
        userId: 'u_1',
      }),
    ]);
    expect(t.lifecycle).toEqual(['u_1']);
  });

  it('creates nothing twice when the sign-up is delivered again', async () => {
    await signUp();
    const first = t.counts();

    await signUp();

    expect(t.counts()).toEqual(first);
  });

  it('reports the new account with its workspace and nothing about the person', async () => {
    await signUp({ name: 'Vincent' });

    expect(t.events).toEqual([
      {
        distinctId: 'u_1',
        event: 'account_created',
        organizationId: t.rows('organization')[0].id,
      },
    ]);
  });

  it('queues the brand prefill for the new brand with the sign-up email', async () => {
    await signUp();

    expect(t.prefills).toEqual([
      {
        brandId: t.rows('brand')[0].id,
        email: 'vincent@acme.com',
        organizationId: t.rows('organization')[0].id,
        userId: 'u_1',
      },
    ]);
  });

  it('queues the prefill without an email when the sign-up carried none', async () => {
    await signUp({ email: null });

    expect(t.prefills).toEqual([
      expect.objectContaining({ email: undefined, userId: 'u_1' }),
    ]);
  });

  it('never promotes an account on Genfeed Cloud', async () => {
    await signUp();

    expect(t.rows('user')[0].platformRole).toBe('USER');
  });

  it('makes the first account of a self-hosted install its superadmin', async () => {
    outside.isSelfHosted = true;
    // Prisma fills this column default; the earlier-account check filters on it.
    t.rows('user')[0].isDefault = false;
    t.addUser('u_later', {
      createdAt: new Date(Date.now() + 60_000),
      isDefault: false,
    });

    await signUp();
    await t.listener.handleUserCreated({ email: null, userId: 'u_later' });

    expect(t.rows('user').map((user) => user.platformRole)).toEqual([
      PlatformRole.SUPERADMIN,
      'USER',
    ]);
  });

  it('still provisions the account when the superadmin step fails', async () => {
    outside.isSelfHosted = true;
    t.world.onQuery = (statement) => {
      if (statement === 'user.update') throw new Error('db down');
    };

    await signUp();

    expect(t.rows('member')).toHaveLength(1);
    expect(t.messages()).toContain(
      'UserProvisioningListener superadmin bootstrap skipped',
    );
  });

  it('lets sign-in through when provisioning fails, and sends nothing on', async () => {
    t.world.onQuery = (statement) => {
      if (statement === 'organization.create') throw new Error('db down');
    };

    await expect(signUp()).resolves.toBeUndefined();

    expect(t.messages()).toContain('Failed to provision Better Auth user u_1');
    expect([t.lifecycle, t.prefills, t.alerts, t.events]).toEqual([
      [],
      [],
      [],
      [],
    ]);
  });

  it('carries on when lifecycle mail cannot be scheduled', async () => {
    t.queues.lifecycle = async () => {
      throw new Error('queue down');
    };

    await signUp();

    expect(t.prefills).toHaveLength(1);
    expect(t.messages()).toContain(
      'UserProvisioningListener lifecycle email scheduling skipped',
    );
    await alertPayload();
  });

  it('carries on when the prefill queue is down', async () => {
    t.queues.prefill = async () => {
      throw new Error('redis down');
    };

    await expect(signUp()).resolves.toBeUndefined();

    await vi.waitFor(() =>
      expect(t.messages()).toContain(
        'UserProvisioningListener brand prefill scheduling skipped',
      ),
    );
    await alertPayload();
  });

  it('does not wait for a stalled prefill queue or operator alert', async () => {
    t.queues.prefill = stalled;
    t.queues.alert = stalled;

    // Waiting on either would run into the test timeout.
    await expect(signUp()).resolves.toBeUndefined();
  });

  describe('operator signup alert', () => {
    it('is sent once, with the provider name, picture and workspace name', async () => {
      await signUp({
        avatar: 'https://lh3.googleusercontent.com/a/photo',
        name: 'Jane Doe',
      });

      await expect(alertPayload()).resolves.toEqual({
        avatar: 'https://lh3.googleusercontent.com/a/photo',
        email: 'vincent@acme.com',
        id: 'u_1',
        location: undefined,
        name: 'Jane Doe',
        organizationLabel: t.rows('organization')[0].label,
      });
      expect(t.alerts).toEqual([
        expect.objectContaining({
          deduplicationKey: 'message.user-created/u_1',
          topic: 'operator.alerts',
        }),
      ]);
    });

    it.each(['http://example.com/a.png', 'https://', 'not a url'])(
      'leaves out the picture %s',
      async (avatar) => {
        await signUp({ avatar });

        await expect(alertPayload()).resolves.toMatchObject({
          avatar: undefined,
        });
      },
    );

    it('names the city, region and country of the sign-up address', async () => {
      Object.assign(t.rows('user')[0], { signupIpAddress: '203.0.113.9' });
      outside.lookupSignupIpLocation = async (ip) =>
        ip === '203.0.113.9'
          ? { city: 'Lisbon', country: 'Portugal', region: 'Lisbon' }
          : null;

      await signUp();

      await expect(alertPayload()).resolves.toMatchObject({
        location: 'Lisbon, Portugal',
      });
    });

    it('goes out without a location when the user cannot be read', async () => {
      t.world.onQuery = (statement, args) => {
        if (
          statement === 'user.findFirst' &&
          (args.select as Row | undefined)?.signupIpAddress
        )
          throw new Error('no connection');
      };

      await signUp();

      await expect(alertPayload()).resolves.toMatchObject({
        location: undefined,
      });
      expect(t.messages()).toContain(
        'UserProvisioningListener signup location unavailable',
      );
    });

    it('is reported to Sentry when it cannot be sent', async () => {
      const failure = new Error('redis publish failed');
      t.queues.alert = async () => {
        throw failure;
      };

      await expect(signUp()).resolves.toBeUndefined();

      await vi.waitFor(() => expect(outside.captured).toEqual([failure]));
      expect(t.messages()).toContain(
        'UserProvisioningListener operator signup alert failed',
      );
    });
  });
});
