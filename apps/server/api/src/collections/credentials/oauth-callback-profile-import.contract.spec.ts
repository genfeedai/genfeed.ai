import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Platform } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const API_SRC = path.resolve(SPEC_DIR, '../..');

const OAUTH_PROFILE_IMPORT_PROVIDERS = [
  Platform.LINKEDIN,
  Platform.REDDIT,
  Platform.TIKTOK,
  Platform.TWITTER,
  Platform.YOUTUBE,
] as const;

describe('OAuth callback profile import contract', () => {
  it('imports avatars through the shared SSRF-guarded credential path', () => {
    const source = readFileSync(
      path.join(
        API_SRC,
        'collections/credentials/services/credentials.service.ts',
      ),
      'utf8',
    );

    expect(source).toContain('assertUrlNotPrivate(profile.avatarUrl)');
    expect(source).toContain('type: FileInputType.URL');
    expect(source).toContain('url: profile.avatarUrl');
  });

  // Facebook connects Pages, never the person who signed in, so its verify
  // hands the Page's profile to the same guarded path through connectAccount.
  it('routes the Facebook Page profile and avatar through connectAccount', () => {
    const source = readFileSync(
      path.join(
        API_SRC,
        'services/integrations/facebook/services/facebook-page-connection.service.ts',
      ),
      'utf8',
    );

    expect(source).toContain('credentialsService.connectAccount(');
    expect(source).toMatch(/\bavatarUrl\b/);
  });

  it('routes the Threads profile and avatar through connectAccount', () => {
    const source = readFileSync(
      path.join(
        API_SRC,
        'services/integrations/threads/controllers/threads.controller.ts',
      ),
      'utf8',
    );

    expect(source).toContain('credentialsService.connectAccount(');
    expect(source).toMatch(/\bavatarUrl\b/);
  });

  it.each(OAUTH_PROFILE_IMPORT_PROVIDERS)(
    'routes %s callback profile and avatar through updateExternalProfile',
    (platform) => {
      const controllerSource = readFileSync(
        path.join(
          API_SRC,
          'services/integrations',
          platform,
          'controllers',
          `${platform}.controller.ts`,
        ),
        'utf8',
      );
      // YouTube verify delegates profile persistence so the controller stays
      // under the complexity limit. The contract follows that call.
      const source =
        platform === Platform.YOUTUBE
          ? `${controllerSource}\n${readFileSync(
              path.join(
                API_SRC,
                'services/integrations/youtube/utils/youtube-oauth-verify-completion.util.ts',
              ),
              'utf8',
            )}`
          : controllerSource;

      if (platform === Platform.YOUTUBE) {
        expect(controllerSource).toContain('completeYoutubeOAuthVerification');
      }
      expect(source).toContain('updateExternalProfile');
      expect(source).toMatch(/\bavatarUrl\b/);
    },
  );
});
