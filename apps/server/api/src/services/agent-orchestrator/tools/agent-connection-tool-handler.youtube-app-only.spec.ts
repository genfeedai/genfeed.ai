import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { AgentConnectionToolHandler } from '@api/services/agent-orchestrator/tools/agent-connection-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { describe, expect, it, vi } from 'vitest';

const ctx: ToolExecutionContext = { organizationId: 'org-1', userId: 'user-1' };

function build() {
  const credentials = new Map([
    ['youtube', { id: 'cred-yt', platform: 'YOUTUBE' }],
    ['twitter', { id: 'cred-tw', platform: 'TWITTER' }],
  ]);
  const credentialsService = {
    findConnectedByHandle: vi.fn(async (handle: string) => [
      handle === '@yt'
        ? { ...credentials.get('youtube'), externalHandle: '@yt' }
        : { ...credentials.get('twitter'), externalHandle: '@tw' },
    ]),
    findOne: vi.fn(async ({ platform }: { platform: string }) =>
      credentials.get(platform),
    ),
  };
  return {
    credentialsService,
    handler: new AgentConnectionToolHandler(credentialsService as never),
  };
}

describe('connection tools keep YouTube in the Genfeed app', () => {
  it.each(OUTSIDE_CALLERS)(
    'refuses a connection status for YouTube for %s without looking it up',
    async (_name, origin) => {
      const { credentialsService, handler } = build();

      await expect(
        runWithActionOrigin(origin, () =>
          handler.getConnectionStatus({ platform: 'youtube' }, ctx),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

      expect(credentialsService.findOne).not.toHaveBeenCalled();
    },
  );

  it.each(OUTSIDE_CALLERS)(
    'starts a connection for another platform but not YouTube for %s',
    async (_name, origin) => {
      const { handler } = build();
      const connect = (platform: string) =>
        runWithActionOrigin(origin, async () =>
          handler.initiateOAuthConnect({ platform }, ctx),
        );

      await expect(connect(' YouTube ')).rejects.toBeInstanceOf(
        YoutubeAppOnlyException,
      );
      await expect(connect('twitter')).resolves.toMatchObject({
        success: true,
      });
    },
  );

  it.each(IN_APP_CALLERS)(
    'starts a YouTube connection for %s',
    async (_name, origin) => {
      const { handler } = build();

      await expect(
        runWithActionOrigin(origin, async () =>
          handler.initiateOAuthConnect({ platform: 'youtube' }, ctx),
        ),
      ).resolves.toMatchObject({ success: true });
    },
  );

  it.each(OUTSIDE_CALLERS)(
    'refuses a handle that belongs to a YouTube channel for %s',
    async (_name, origin) => {
      const { handler } = build();

      await expect(
        runWithActionOrigin(origin, () =>
          handler.resolveHandle({ handle: '@yt' }, ctx),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
    },
  );

  it.each(OUTSIDE_CALLERS)(
    'still answers for another platform for %s',
    async (_name, origin) => {
      const { handler } = build();

      const status = await runWithActionOrigin(origin, () =>
        handler.getConnectionStatus({ platform: 'twitter' }, ctx),
      );
      const resolved = await runWithActionOrigin(origin, () =>
        handler.resolveHandle({ handle: '@tw' }, ctx),
      );

      expect(status.data).toMatchObject({ connected: true });
      expect(resolved.data).toMatchObject({ credentialId: 'cred-tw' });
    },
  );

  it.each(IN_APP_CALLERS)(
    'still answers for YouTube for %s',
    async (_name, origin) => {
      const { handler } = build();

      const status = await runWithActionOrigin(origin, () =>
        handler.getConnectionStatus({ platform: 'youtube' }, ctx),
      );
      const resolved = await runWithActionOrigin(origin, () =>
        handler.resolveHandle({ handle: '@yt' }, ctx),
      );

      expect(status.data).toMatchObject({ connected: true });
      expect(resolved.data).toMatchObject({ credentialId: 'cred-yt' });
    },
  );
});
