import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { SlackController } from '@api/services/integrations/slack/controllers/slack.controller';
import { SlackService } from '@api/services/integrations/slack/services/slack.service';
import {
  adminUser,
  memberUser,
  sessionBrandId,
  targetOrganizationId,
  tenantReadRequest,
} from '@api-test/helpers/tenant-read.fixture';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

const CHANNELS = [{ id: 'C1', isPrivate: false, name: 'general' }];

describe('SlackController verify', () => {
  it('refuses a pending connection outside the brands the caller may reach', async () => {
    const pending = {
      brandId: 'brand-1',
      id: 'credential-1',
      organizationId: memberUser.organizationId,
    };
    const exchangedCodes: string[] = [];
    const module = await Test.createTestingModule({
      controllers: [SlackController],
      providers: [
        {
          provide: CredentialsService,
          useValue: {
            claimPendingOAuthCredential: async (
              _state: string,
              _platform: string,
              scope: { allowedBrandIds?: readonly string[] },
            ) =>
              (scope.allowedBrandIds?.includes(pending.brandId) ?? true)
                ? pending
                : null,
            connectAccount: async (id: string) => ({ id, isConnected: true }),
            findOne: async () => null,
          },
        },
        {
          provide: SlackService,
          useValue: {
            exchangeCodeForToken: async (code: string) => {
              exchangedCodes.push(code);
              return { accessToken: 'xoxb-test', teamId: 'T1' };
            },
          },
        },
        { provide: BrandsService, useValue: {} },
      ],
    }).compile();
    const controller = module.get(SlackController);
    const verifyOn = (brandId: string) => {
      const user = { ...memberUser, allowedBrandIds: [brandId] };
      return controller.verify(tenantReadRequest(user), user, 'code', 'state');
    };

    await expect(verifyOn('brand-2')).rejects.toThrow(HttpException);
    expect(exchangedCodes).toEqual([]);

    await verifyOn('brand-1');
    expect(exchangedCodes).toEqual(['code']);
  });
});

describe('SlackController verify scopes', () => {
  it('saves the bot scopes Slack granted on the workspace connection', async () => {
    const pending = {
      brandId: 'brand-1',
      id: 'credential-1',
      organizationId: memberUser.organizationId,
    };
    const connectAccount = vi.fn(async (id: string) => ({
      id,
      isConnected: true,
    }));
    const module = await Test.createTestingModule({
      controllers: [SlackController],
      providers: [
        {
          provide: CredentialsService,
          useValue: {
            claimPendingOAuthCredential: async () => pending,
            connectAccount,
            findOne: async () => null,
          },
        },
        {
          provide: SlackService,
          useValue: {
            exchangeCodeForToken: async () => ({
              accessToken: 'xoxb-test',
              scope: 'im:history,chat:write',
              teamId: 'T1',
              teamName: 'Acme',
            }),
          },
        },
        { provide: BrandsService, useValue: {} },
      ],
    }).compile();
    const controller = module.get(SlackController);
    const user = { ...memberUser, allowedBrandIds: ['brand-1'] };

    await controller.verify(tenantReadRequest(user), user, 'code', 'state');

    expect(connectAccount).toHaveBeenCalledWith(
      'credential-1',
      memberUser.organizationId,
      { handle: 'Acme', id: 'T1', name: 'Acme' },
      {
        accessToken: 'xoxb-test',
        grantedScopes: ['chat:write', 'im:history'],
        grantedScopesCapturedAt: expect.any(Date),
      },
    );
  });
});

describe('SlackController channels', () => {
  async function setup() {
    // A workspace is connected only for the target organization, so a lookup
    // under any other organization finds nothing.
    const credentialsService = {
      resolveBrandAccount: vi.fn(
        async ({ organizationId }: { organizationId: string }) =>
          organizationId === targetOrganizationId
            ? { accessToken: EncryptionUtil.encrypt('xoxb-test') }
            : null,
      ),
    };
    const slackService = {
      listChannels: vi.fn(async (token: string) =>
        token === 'xoxb-test' ? CHANNELS : [],
      ),
    };
    const module = await Test.createTestingModule({
      controllers: [SlackController],
      providers: [
        { provide: CredentialsService, useValue: credentialsService },
        { provide: SlackService, useValue: slackService },
        { provide: BrandsService, useValue: {} },
      ],
    }).compile();
    return module.get(SlackController);
  }

  it('lists the channels of the workspace connected to the session organization', async () => {
    const controller = await setup();
    const user = { ...memberUser, organizationId: targetOrganizationId };

    const result = await controller.channels(
      user,
      tenantReadRequest(user),
      sessionBrandId,
      '',
    );

    expect(result).toEqual({ data: CHANNELS });
  });

  it('reads the pinned organization for a verified superadmin override', async () => {
    const controller = await setup();

    const result = await controller.channels(
      adminUser,
      tenantReadRequest(adminUser),
      sessionBrandId,
      '',
      targetOrganizationId,
    );

    expect(result).toEqual({ data: CHANNELS });
  });

  it('answers not found when the session organization has no workspace', async () => {
    const controller = await setup();

    await expect(
      controller.channels(
        memberUser,
        tenantReadRequest(memberUser),
        sessionBrandId,
        '',
      ),
    ).rejects.toThrow(HttpException);
  });

  it('refuses a member who names another organization', async () => {
    const controller = await setup();

    await expect(
      controller.channels(
        memberUser,
        tenantReadRequest(memberUser),
        sessionBrandId,
        '',
        targetOrganizationId,
      ),
    ).rejects.toThrow(HttpException);
  });
});
