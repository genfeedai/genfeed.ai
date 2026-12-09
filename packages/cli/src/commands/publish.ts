import { checkbox, input } from '@inquirer/prompts';
import { Command } from 'commander';
import ora from 'ora';
import { type ArticleDeliveryMode, deliverArticle } from '@/api/articles';
import { get, post, requireAuth } from '@/api/client';
import { flattenCollection, flattenSingle, type JsonApiDocument } from '@/api/json-api';
import { formatSuccess, formatWarning, print } from '@/ui/theme';
import { GenfeedError, handleError } from '@/utils/errors';

interface PublishResponse {
  id: string;
}

interface Credential {
  externalHandle?: string;
  id: string;
  isConnected?: boolean;
  label?: string;
  platform?: string;
}

function parsePlatforms(raw: string | undefined): string[] {
  if (!raw) return [];

  return [
    ...new Set(
      raw
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
}

function credentialLabel(credential: Credential): string {
  const base = credential.label ?? credential.externalHandle ?? credential.id;
  const platform = credential.platform ? ` (${credential.platform})` : '';
  return `${base}${platform}`;
}

export const publishCommand = new Command('publish')
  .description('Publish content or deliver/schedule an article to social media platforms')
  .argument('<ingredientId>', 'ID of the content (or article ID with --article) to publish')
  .option('-p, --platforms <platforms>', 'Comma-separated platforms (twitter,instagram,linkedin)')
  .option('--credential <id>', 'Credential ID to publish with')
  .option('-c, --caption <caption>', 'Post caption')
  .option('--status <status>', 'Post status (scheduled or draft)', 'scheduled')
  .option('--scheduled-date <iso>', 'Scheduled date in ISO-8601 format')
  .option('--article', 'Treat the ID as an article (including x-article) and deliver/schedule it')
  .option('--mode <mode>', 'Article delivery mode: publish, draft, or schedule')
  .option('--json', 'Output as JSON')
  .action(async (ingredientId, options) => {
    try {
      await requireAuth();

      const spinner = ora('Fetching connected accounts...').start();
      const credentialsResponse = await get<JsonApiDocument>('/credentials');
      const credentials = flattenCollection<Credential>(credentialsResponse);
      spinner.stop();

      const connectedCredentials = credentials.filter(
        (credential) => credential.isConnected !== false
      );
      if (connectedCredentials.length === 0) {
        print(formatWarning('No connected social accounts found.'));
        print(formatWarning('Connect an account first in the Genfeed web app.'));
        return;
      }

      let selectedCredentials: Credential[] = [];

      if (options.credential) {
        const selected = connectedCredentials.find(
          (credential) => credential.id === options.credential
        );
        if (!selected) {
          throw new GenfeedError(
            `Credential not found or not connected: ${options.credential}`,
            'Use `gf publish <ingredientId>` without --credential to pick from connected accounts.'
          );
        }
        selectedCredentials = [selected];
      } else {
        const platforms = parsePlatforms(options.platforms);

        if (platforms.length > 0) {
          selectedCredentials = platforms
            .map((platform) =>
              connectedCredentials.find(
                (credential) => credential.platform?.toLowerCase() === platform
              )
            )
            .filter((credential): credential is Credential => Boolean(credential));

          const resolvedPlatforms = new Set(
            selectedCredentials.map((credential) => credential.platform?.toLowerCase())
          );
          const missingPlatforms = platforms.filter((platform) => !resolvedPlatforms.has(platform));
          for (const platform of missingPlatforms) {
            print(formatWarning(`No connected credential found for platform: ${platform}`));
          }
        } else {
          const selectedIds = await checkbox({
            choices: connectedCredentials.map((credential) => ({
              name: credentialLabel(credential),
              value: credential.id,
            })),
            message: 'Select connected account(s) to publish with:',
          });

          selectedCredentials = connectedCredentials.filter((credential) =>
            selectedIds.includes(credential.id)
          );
        }
      }

      if (selectedCredentials.length === 0) {
        print(formatWarning('No publish targets selected.'));
        return;
      }

      if (options.article) {
        const mode: ArticleDeliveryMode =
          (options.mode as ArticleDeliveryMode | undefined) ??
          (options.scheduledDate ? 'schedule' : 'publish');
        if (!['publish', 'draft', 'schedule'].includes(mode)) {
          throw new GenfeedError(
            `Invalid --mode value: ${options.mode}`,
            'Use publish, draft, or schedule.'
          );
        }
        if (mode === 'schedule' && !options.scheduledDate) {
          throw new GenfeedError('--scheduled-date is required when --mode is schedule.');
        }

        const deliverSpinner = ora(
          `Delivering article to ${selectedCredentials.length} account(s)...`
        ).start();
        const deliveries: Array<{
          credentialId: string;
          platform: string;
          releaseId: string;
          status: string;
        }> = [];
        const failures: Array<{
          credentialId: string;
          error: string;
          platform: string;
        }> = [];

        for (const credential of selectedCredentials) {
          try {
            const release = await deliverArticle(ingredientId, {
              credentialId: credential.id,
              mode,
              ...(options.scheduledDate ? { scheduledDate: options.scheduledDate } : {}),
            });
            deliveries.push({
              credentialId: credential.id,
              platform: credential.platform ?? 'unknown',
              releaseId: release.id,
              status: release.status,
            });
          } catch (error) {
            failures.push({
              credentialId: credential.id,
              error: error instanceof Error ? error.message : String(error),
              platform: credential.platform ?? 'unknown',
            });
          }
        }

        deliverSpinner.stop();

        if (options.json) {
          print(JSON.stringify({ deliveries, failures }, null, 2));
          return;
        }

        for (const delivery of deliveries) {
          print(
            formatSuccess(
              `Queued article delivery release ${delivery.releaseId} (${delivery.status}) for ${delivery.platform} (${delivery.credentialId})`
            )
          );
        }

        for (const failure of failures) {
          print(
            formatWarning(
              `Failed for ${failure.platform} (${failure.credentialId}): ${failure.error}`
            )
          );
        }

        if (deliveries.length === 0) {
          throw new GenfeedError('Failed to deliver article to any selected target.');
        }
        return;
      }

      let description: string = options.caption ?? '';
      if (!description) {
        description = await input({
          message: 'Post caption (optional):',
        });
      }

      const createSpinner = ora(
        `Publishing to ${selectedCredentials.length} account(s)...`
      ).start();
      const results: Array<{
        credentialId: string;
        platform: string;
        postId: string;
      }> = [];
      const failures: Array<{
        credentialId: string;
        error: string;
        platform: string;
      }> = [];

      const nowIso = new Date().toISOString();
      const status = String(options.status || 'scheduled').toLowerCase();

      for (const credential of selectedCredentials) {
        const payload: Record<string, unknown> = {
          credentialId: credential.id,
          description,
          ingredients: [ingredientId],
          label: description ? description.slice(0, 80) : `CLI post ${nowIso}`,
          status,
        };

        if (status === 'scheduled') {
          payload.scheduledDate = options.scheduledDate ?? nowIso;
          payload.timezone = 'UTC';
        }

        try {
          const response = await post<JsonApiDocument>('/posts', payload);
          const result = flattenSingle<PublishResponse>(response);
          results.push({
            credentialId: credential.id,
            platform: credential.platform ?? 'unknown',
            postId: result.id,
          });
        } catch (error) {
          failures.push({
            credentialId: credential.id,
            error: error instanceof Error ? error.message : String(error),
            platform: credential.platform ?? 'unknown',
          });
        }
      }

      createSpinner.stop();

      if (options.json) {
        print(
          JSON.stringify(
            {
              failures,
              results,
            },
            null,
            2
          )
        );
        return;
      }

      for (const result of results) {
        print(
          formatSuccess(
            `Created post ${result.postId} for ${result.platform} (${result.credentialId})`
          )
        );
      }

      for (const failure of failures) {
        print(
          formatWarning(
            `Failed for ${failure.platform} (${failure.credentialId}): ${failure.error}`
          )
        );
      }

      if (results.length === 0) {
        throw new GenfeedError('Failed to create any posts for publishing targets.');
      }

      if (failures.length > 0) {
        print(formatWarning(`${failures.length} target(s) failed.`));
      }
    } catch (error) {
      handleError(error);
    }
  });
