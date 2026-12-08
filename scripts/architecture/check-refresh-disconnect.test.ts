import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatRefreshDisconnectReport,
  scanRefreshDisconnectContent,
} from './check-refresh-disconnect';

const ROOT = path.resolve(import.meta.dirname, '../..');

describe('check-refresh-disconnect', () => {
  it('catches direct isConnected: false writes in pre-dccf336296 provider refresh copies', () => {
    const preFixTikTok = `
      export class TiktokService {
        async refreshToken(organizationId: string, brandId: string) {
          try {
            return await this.callProvider();
          } catch (error: unknown) {
            if (this.isAuthError(error)) {
              await this.credentialsService.patch(credential.id, {
                isConnected: false,
              });
            }
            throw error;
          }
        }
      }
    `;

    const preFixDiscord = `
      export class DiscordService {
        async refreshAccessToken(credentialId: string) {
          try {
            return await this.exchange();
          } catch (error: unknown) {
            await this.credentialsService.patch(credentialId, { isConnected: false });
            throw error;
          }
        }
      }
    `;

    const tikTokViolations = scanRefreshDisconnectContent(
      'apps/server/api/src/services/integrations/tiktok/services/tiktok.service.ts',
      preFixTikTok,
    );
    const discordViolations = scanRefreshDisconnectContent(
      'apps/server/api/src/services/integrations/discord/services/discord.service.ts',
      preFixDiscord,
    );

    expect(tikTokViolations).toEqual([
      {
        file: 'apps/server/api/src/services/integrations/tiktok/services/tiktok.service.ts',
        line: 9,
        scope: 'refreshToken',
      },
    ]);
    expect(discordViolations).toEqual([
      {
        file: 'apps/server/api/src/services/integrations/discord/services/discord.service.ts',
        line: 7,
        scope: 'refreshAccessToken',
      },
    ]);

    const report = formatRefreshDisconnectReport(tikTokViolations);
    expect(report).toContain('disconnectBrandAccountUnlessRefreshedByPeer');
    expect(report).toContain('tiktok.service.ts:9');
  });

  it('catches a helper method called by refreshToken that writes isConnected: false', () => {
    const helperBypass = `
      export class GoogleBusinessService {
        async refreshToken(organizationId: string, brandId: string) {
          try {
            return await this.exchange();
          } catch (error: unknown) {
            await this.markDisconnected(credential, error);
            throw error;
          }
        }

        async markDisconnected(credential: { id: string }, _error: unknown) {
          await this.credentialsService.patch(credential.id, {
            isConnected: false,
          });
        }
      }
    `;

    expect(
      scanRefreshDisconnectContent(
        'apps/server/api/src/services/integrations/google-business/services/google-business.service.ts',
        helperBypass,
      ),
    ).toEqual([
      {
        file: 'apps/server/api/src/services/integrations/google-business/services/google-business.service.ts',
        line: 14,
        scope: 'markDisconnected',
      },
    ]);
  });

  it('catches direct writes inside a token-refresh or refresh-disconnect utility file', () => {
    const wrapperBypass = `
      export async function disconnectLinkedInOnRefreshFailure(id: string) {
        await store.patch(id, { isConnected: false });
      }
    `;

    expect(
      scanRefreshDisconnectContent(
        'apps/server/api/src/services/integrations/linkedin/utils/linkedin-refresh-disconnect.util.ts',
        wrapperBypass,
      ),
    ).toEqual([
      {
        file: 'apps/server/api/src/services/integrations/linkedin/utils/linkedin-refresh-disconnect.util.ts',
        line: 3,
        scope: 'disconnectLinkedInOnRefreshFailure',
      },
    ]);
  });

  it('allows the shared credential-refresh-disconnect helper itself', () => {
    const helperPath =
      'apps/server/api/src/collections/credentials/utils/credential-refresh-disconnect.util.ts';
    const content = readFileSync(path.join(ROOT, helperPath), 'utf8');

    expect(scanRefreshDisconnectContent(helperPath, content)).toEqual([]);
  });

  it('allows linkedin-refresh-disconnect.util.ts when it delegates to the shared helper', () => {
    const wrapperPath =
      'apps/server/api/src/services/integrations/linkedin/utils/linkedin-refresh-disconnect.util.ts';
    const content = readFileSync(path.join(ROOT, wrapperPath), 'utf8');

    expect(scanRefreshDisconnectContent(wrapperPath, content)).toEqual([]);
  });

  it('allows manual user disconnects in controllers outside token refresh', () => {
    const controllerDisconnect = `
      export class DiscordController {
        async disconnect(credentialId: string) {
          await this.credentialsService.patch(credentialId, {
            isConnected: false,
          });
        }
      }
    `;

    expect(
      scanRefreshDisconnectContent(
        'apps/server/api/src/services/integrations/discord/controllers/discord.controller.ts',
        controllerDisconnect,
      ),
    ).toEqual([]);
  });
});
