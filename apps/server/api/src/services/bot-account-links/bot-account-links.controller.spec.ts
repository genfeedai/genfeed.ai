import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { BotAccountLinksController } from '@api/services/bot-account-links/bot-account-links.controller';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import type { SlackBotApiService } from '@api/services/integrations/slack/services/slack-bot-api.service';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';
import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import { defer, firstValueFrom } from 'rxjs';

const superadmin: AuthenticatedUser = {
  brandId: testId('brand'),
  id: testId('user'),
  isSuperAdmin: true,
  organizationId: testId('org'),
  userId: testId('user'),
};

/** Runs the list route as a request does: interceptor, handler, CLOUD guard. */
async function requestList(query: Record<string, string>) {
  const controller = new BotAccountLinksController(
    new BotAccountLinksService(
      asPrismaService({
        botAccountLink: {
          findMany: async (args: unknown) => {
            assertTenantScopedQuery({
              args,
              isCloud: true,
              model: 'BotAccountLink',
              operation: 'findMany',
              tenantModelNames: new Set(['BotAccountLink']),
            });
            return [];
          },
        },
      }),
      {} as unknown as BrandAccessService,
      {} as unknown as CacheService,
      asConfigService({ get: () => undefined }),
      {} as unknown as DiscordBotApiService,
      {
        getFeatureSettingsState: async () => ({ settings: { flags: {} } }),
      } as unknown as PlatformSettingsService,
      {} as unknown as SlackBotApiService,
    ),
  );
  const request = {
    context: { ...superadmin },
    method: 'GET',
    query,
    user: superadmin,
  };
  const execution = {
    getClass: () => BotAccountLinksController,
    getHandler: () => BotAccountLinksController.prototype.list,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;

  return firstValueFrom(
    new TenantContextInterceptor().intercept(execution, {
      handle: () => defer(() => controller.list(superadmin)),
    }),
  );
}

describe('BotAccountLinksController', () => {
  it('lists the connections of the open workspace', async () => {
    await expect(requestList({})).resolves.toMatchObject({ links: [] });
  });

  it('refuses a superadmin who names another organization', async () => {
    await expect(
      requestList({ organizationId: testId('org', 2) }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
