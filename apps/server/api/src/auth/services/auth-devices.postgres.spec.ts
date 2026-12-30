import { randomUUID } from 'node:crypto';
import type { SignOutDeviceDto } from '@api/auth/dto/auth-device.dto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { DESKTOP_SESSION_API_KEY_KIND } from '@genfeedai/contracts/constants';
import {
  PRISMA_MODEL_METADATA,
  type Prisma,
  PrismaClient,
} from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { tenantModelsFromMetadata } from '@libs/prisma/discover-tenant-models';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { createTenantGuardExtension } from '@libs/prisma/tenant-guard.extension';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthDevicesService } from './auth-devices.service';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: CI provisions this fully migrated, disposable database for the
// *.postgres.spec.ts suites. Never DATABASE_URL, never a shared server.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error('Device list proof needs a disposable local database');
  }
}

const HOUR = 60 * 60 * 1000;
const BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/143.0.0.0 Safari/537.36';

describe.skipIf(!connectionString)('signed-in devices on PostgreSQL', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const forgetKey = vi.fn(async (..._ids: string[]) => undefined);
  // The guard of the hosted product, which refuses a query outside the
  // organization of the request.
  const guarded = asPrismaService(
    prisma.$extends(
      createTenantGuardExtension({
        isCloud: true,
        tenantModelNames: new Set(
          tenantModelsFromMetadata(PRISMA_MODEL_METADATA).map(
            ({ model }) => model,
          ),
        ),
      }),
    ),
  );
  const devices = new AuthDevicesService(
    { invalidateRotationCaches: forgetKey } as unknown as ApiKeysService,
    createMockLogger(),
    guarded,
    new PushDevicesService(guarded),
  );
  const run = randomUUID();
  const userId = `devices-user-${run}`;
  const strangerId = `devices-stranger-${run}`;
  const organizationId = `devices-org-${run}`;
  const otherOrganizationId = `devices-other-org-${run}`;
  const inRequest = <T>(work: () => Promise<T>) =>
    runWithTenantContext({ organizationId }, work);
  const service = {
    list: (caller: User) => inRequest(() => devices.list(caller)),
    signOut: (caller: User, dto: SignOutDeviceDto) =>
      inRequest(() => devices.signOut(caller, dto)),
    signOutOthers: (caller: User) =>
      inRequest(() => devices.signOutOthers(caller)),
  };
  const current = `devices-current-${run}`;
  const user = { sessionId: current, userId } as User;

  const addSession = (
    id: string,
    session: Partial<Prisma.SessionUncheckedCreateInput> = {},
  ) =>
    prisma.session.create({
      data: {
        expiresAt: new Date(Date.now() + HOUR),
        id,
        token: id,
        userAgent: BROWSER,
        userId,
        ...session,
      },
    });
  const addDesktop = async (
    id: string,
    session: Partial<Prisma.SessionUncheckedCreateInput> = {},
  ) => {
    await prisma.apiKey.create({
      data: {
        id: `key-${id}`,
        key: `key-${id}`,
        label: 'Desktop',
        metadata: { kind: DESKTOP_SESSION_API_KEY_KIND },
        organizationId,
        userId,
      },
    });
    await addSession(id, {
      desktopApiKeyId: `key-${id}`,
      userAgent: 'Genfeed Desktop on Mac',
      ...session,
    });
  };
  const isKeyRevoked = async (id: string) =>
    (await prisma.apiKey.findUniqueOrThrow({ where: { id: `key-${id}` } }))
      .isRevoked;
  const listIds = async () => (await service.list(user)).map(({ id }) => id);
  const cleanUp = async () => {
    const users = { in: [userId, strangerId] };
    await prisma.notificationDevice.deleteMany({ where: { userId: users } });
    await prisma.apiKey.deleteMany({ where: { userId: users } });
    await prisma.organization.deleteMany({
      where: { id: { in: [organizationId, otherOrganizationId] } },
    });
    await prisma.user.deleteMany({ where: { id: users } });
  };

  beforeEach(async () => {
    forgetKey.mockClear();
    await cleanUp();
    await prisma.user.createMany({
      data: [userId, strangerId].map((id) => ({ handle: id, id })),
    });
    await prisma.organization.createMany({
      data: [organizationId, otherOrganizationId].map((id) => ({
        id,
        label: 'Devices',
        slug: id,
        userId,
      })),
    });
    await addSession(current);
  });
  afterAll(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  it('lists the web, desktop and phone sessions of this person only', async () => {
    await addDesktop('desktop');
    await addSession('phone', { userAgent: 'Genfeed app on iPhone 17 Pro' });
    await addSession('expired', { expiresAt: new Date(Date.now() - HOUR) });
    await addSession('operator', { impersonatedBy: strangerId });
    await addSession('stranger', { userId: strangerId });

    const devices = await service.list(user);

    expect(devices[0]).toMatchObject({
      browser: 'Chrome',
      id: current,
      isCurrent: true,
      kind: 'browser',
      os: 'macOS',
    });
    expect(devices).toHaveLength(3);
    expect(devices).toContainEqual(
      expect.objectContaining({
        id: 'phone',
        isCurrent: false,
        kind: 'phone',
        name: 'iPhone 17 Pro',
      }),
    );
    expect(devices).toContainEqual(
      expect.objectContaining({ id: 'desktop', kind: 'desktop', name: 'Mac' }),
    );
    expect(JSON.stringify(devices)).not.toMatch(/token|ipAddress|key-/);
  });

  it('keeps a computer listed while its key still works', async () => {
    const expiresAt = new Date(Date.now() - HOUR);
    await addDesktop('idle', { expiresAt });
    await addDesktop('gone', { expiresAt });
    await prisma.apiKey.update({
      data: { isRevoked: true },
      where: { id: 'key-gone' },
    });

    expect(await listIds()).toEqual([current, 'idle']);
    await service.signOut(user, { deviceId: 'idle' });
    expect(await listIds()).toEqual([current]);
    expect(await isKeyRevoked('idle')).toBe(true);
  });

  it('signs a computer out together with its key, and nothing else', async () => {
    await addDesktop('desktop');
    await addDesktop('laptop');

    await service.signOut(user, { deviceId: 'desktop' });

    expect((await listIds()).sort()).toEqual([current, 'laptop'].sort());
    expect(await isKeyRevoked('desktop')).toBe(true);
    expect(await isKeyRevoked('laptop')).toBe(false);
    expect(forgetKey.mock.calls).toEqual([
      [organizationId, 'key-desktop', 'key-desktop'],
    ]);
  });

  it('stops notifications when a phone is signed out, not for a browser', async () => {
    await prisma.notificationDevice.createMany({
      data: [
        { organizationId, userId },
        { organizationId: otherOrganizationId, userId },
        { organizationId, userId: strangerId },
      ].map((phone) => ({ ...phone, platform: 'ios', token: run })),
    });
    const countNotified = (id: string) =>
      prisma.notificationDevice.count({
        where: { isDeleted: false, userId: id },
      });
    await addSession('browser');
    await addSession('phone', { userAgent: 'Genfeed app on iPhone' });

    await service.signOut(user, { deviceId: 'browser' });
    expect(await countNotified(userId)).toBe(2);
    await service.signOut(user, { deviceId: 'phone' });
    expect(await countNotified(userId)).toBe(0);
    expect(await countNotified(strangerId)).toBe(1);
  });

  it('signs out every device but this one, and nobody else', async () => {
    await addDesktop('desktop');
    await addSession('phone', { userAgent: 'Genfeed app on iPhone' });
    await addSession('stranger', { userId: strangerId });

    await service.signOutOthers(user);

    expect(await listIds()).toEqual([current]);
    expect(await isKeyRevoked('desktop')).toBe(true);
    expect(await prisma.session.count({ where: { userId: strangerId } })).toBe(
      1,
    );
  });

  it('refuses this device, an unknown one and one of another person', async () => {
    await addSession('stranger', { userId: strangerId });

    await expect(
      service.signOut(user, { deviceId: current }),
    ).rejects.toMatchObject({ status: 400 });
    for (const deviceId of ['unknown', 'stranger']) {
      await expect(service.signOut(user, { deviceId })).rejects.toMatchObject({
        status: 404,
      });
    }
    expect(await listIds()).toEqual([current]);
    expect(await prisma.session.count({ where: { id: 'stranger' } })).toBe(1);
  });

  it.each([
    ['an API key', { isApiKey: true }, {}],
    ['a session that was signed out', { sessionId: 'signed-out' }, {}],
    ['an operator viewing as the person', {}, { impersonatedBy: 'operator' }],
    ['the admin command line', {}, { userAgent: '' }],
  ])('refuses %s', async (_caller, caller, session) => {
    await prisma.session.update({ data: session, where: { id: current } });
    await addSession('phone', { userAgent: 'Genfeed app on iPhone' });
    const denied = { ...user, ...caller } as User;

    const attempts = [
      () => service.list(denied),
      () => service.signOut(denied, { deviceId: 'phone' }),
      () => service.signOutOthers(denied),
    ];
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toMatchObject({ status: 403 });
    }
    expect(await prisma.session.count({ where: { id: 'phone' } })).toBe(1);
  });
});
