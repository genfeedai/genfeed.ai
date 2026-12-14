import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { PushDevicesController } from '@api/services/notifications/push-devices/push-devices.controller';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

describe('PushDevicesController', () => {
  let controller: PushDevicesController;
  const registered: Array<{
    organizationId: string;
    userId: string;
    platform: string;
    token: string;
  }> = [];
  const unregistered: Array<{
    organizationId: string;
    userId: string;
    token: string;
  }> = [];

  const user = {
    id: 'user_1',
    organizationId: 'org_1',
    userId: 'user_1',
  } as AuthenticatedUser;

  const request = {
    get: () => 'api.genfeed.ai',
    headers: {},
    originalUrl: '/v1/notifications/register',
    protocol: 'https',
  } as unknown as Request;

  beforeEach(async () => {
    registered.length = 0;
    unregistered.length = 0;
    const now = new Date('2026-12-14T10:00:00Z');
    const pushDevicesService = {
      register: async (
        organizationId: string,
        userId: string,
        dto: { platform: string; token: string },
      ) => {
        registered.push({
          organizationId,
          platform: dto.platform,
          token: dto.token,
          userId,
        });
        return {
          createdAt: now,
          id: 'dev_1',
          lastSeenAt: now,
          organizationId,
          platform: dto.platform,
          token: dto.token,
          updatedAt: now,
          userId,
        };
      },
      unregister: async (
        organizationId: string,
        userId: string,
        dto: { token: string },
      ) => {
        unregistered.push({ organizationId, token: dto.token, userId });
        return { unregistered: true };
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PushDevicesController],
      providers: [
        { provide: PushDevicesService, useValue: pushDevicesService },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(PushDevicesController);
  });

  it('registers a device scoped to the authenticated user and organization and serializes it', async () => {
    const response = await controller.register(request, user, {
      platform: 'ios',
      token: 'ExponentPushToken[abc123]',
    });

    expect(registered).toEqual([
      {
        organizationId: 'org_1',
        platform: 'ios',
        token: 'ExponentPushToken[abc123]',
        userId: 'user_1',
      },
    ]);
    expect(response).toMatchObject({
      data: {
        attributes: {
          organizationId: 'org_1',
          platform: 'ios',
          token: 'ExponentPushToken[abc123]',
          userId: 'user_1',
        },
        id: 'dev_1',
        type: 'notification-device',
      },
    });
  });

  it('unregisters a device scoped to the authenticated user and organization', async () => {
    const result = await controller.unregister(user, {
      token: 'ExponentPushToken[abc123]',
    });

    expect(result).toEqual({ unregistered: true });
    expect(unregistered).toEqual([
      {
        organizationId: 'org_1',
        token: 'ExponentPushToken[abc123]',
        userId: 'user_1',
      },
    ]);
  });
});
