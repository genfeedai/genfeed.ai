import { Command } from 'commander';
import {
  listOperatorKeys,
  mintOperatorKey,
  mintPartnerApiKey,
  parsePartnerKeyLevels,
  revokeOperatorKey,
} from '@/operations/admin';
import {
  formatHeader,
  formatLabel,
  formatSuccess,
  formatWarning,
  print,
  printJson,
} from '@/ui/theme';
import { handleError } from '@/utils/errors';
import { wantsJson } from '@/utils/options';

interface PartnerKeyCreateOptions {
  allowedBrand?: string[];
  brand?: string;
  description?: string;
  expiresInDays?: number;
  label: string;
  level?: string[];
  org: string;
  yes?: boolean;
}

interface OperatorKeyCreateOptions {
  allowedIp?: string[];
  expiresInDays?: number;
  label: string;
  yes?: boolean;
}

export function createPartnerKeyCommand(): Command {
  return new Command('partner-key')
    .description('Mint partner API keys (scopes a user cannot grant to their own key)')
    .addCommand(
      new Command('create')
        .description(
          'Mint a partner key for an organization (preview unless --yes). Default: images=write, brands=write'
        )
        .requiredOption('--org <organizationId>', 'Organization id')
        .requiredOption('--label <label>', 'Key name shown in the organization settings')
        .option(
          '--level <resource=level...>',
          'Override the levels, e.g. images=write brands=read (none, read or write)'
        )
        .option('--brand <brandId>', 'Default brand for generation calls')
        .option(
          '--allowed-brand <brandId...>',
          'Limit the key to these brands (default: every brand in the organization)'
        )
        .option('--description <text>', 'What the key is for')
        .option('--expires-in-days <days>', 'Expire the key after N days', Number)
        .option('--yes', 'Mint the key')
        .option('--json', 'Output as JSON')
        .action(async (options: PartnerKeyCreateOptions, command: Command) => {
          try {
            const levels = options.level ? parsePartnerKeyLevels(options.level) : undefined;
            if (!options.yes) {
              print(formatHeader('Partner key (preview)\n'));
              print(formatLabel('Organization', options.org));
              print(formatLabel('Label', options.label));
              print(
                formatLabel(
                  'Levels',
                  levels
                    ? Object.entries(levels)
                        .map(([resource, level]) => `${resource}=${level}`)
                        .join(', ')
                    : 'images=write, brands=write (partner default)'
                )
              );
              if (options.brand) print(formatLabel('Default brand', options.brand));
              print(
                formatLabel(
                  'Brands',
                  options.allowedBrand ? options.allowedBrand.join(', ') : 'every brand'
                )
              );
              print(formatWarning('Re-run with --yes to mint the key. It is shown once.'));
              return;
            }
            const minted = await mintPartnerApiKey(options.org, {
              allowedBrandIds: options.allowedBrand,
              defaultBrandId: options.brand,
              description: options.description,
              expiresInDays: options.expiresInDays,
              label: options.label,
              levels,
            });
            if (wantsJson(command)) {
              printJson(minted);
              return;
            }
            print(formatSuccess(`Minted partner key ${minted.apiKeyId}`));
            print(formatLabel('Scopes', minted.scopes.join(', ')));
            print(formatLabel('Owner', minted.userId));
            if (minted.allowedBrandIds) {
              print(formatLabel('Brands', minted.allowedBrandIds.join(', ')));
            }
            if (minted.expiresAt) print(formatLabel('Expires', minted.expiresAt));
            print(formatLabel('Key', minted.key));
            print(formatWarning('Store this key now. It will not be shown again.'));
          } catch (error) {
            handleError(error);
          }
        })
    );
}

export function createOperatorKeyCommand(): Command {
  return new Command('operator-key')
    .description(
      'Read-only keys for headless agents on the admin MCP (/mcp/admin). Revocable, shown once'
    )
    .addCommand(
      new Command('create')
        .description(
          'Mint a key bound to the organization you are signed in to (preview unless --yes)'
        )
        .requiredOption('--label <label>', 'Key name, e.g. the agent that will use it')
        .option(
          '--expires-in-days <days>',
          'Expire the key after N days (default 90, at most 365)',
          Number
        )
        .option(
          '--allowed-ip <ip...>',
          'Accept the key only from these IP addresses (default: any)'
        )
        .option('--yes', 'Mint the key')
        .option('--json', 'Output as JSON')
        .action(async (options: OperatorKeyCreateOptions, command: Command) => {
          try {
            if (!options.yes) {
              print(formatHeader('Operator key (preview)\n'));
              print(formatLabel('Label', options.label));
              print(formatLabel('Access', 'read only, reviewed operator routes'));
              print(formatLabel('Expires', `${options.expiresInDays ?? 90} days`));
              print(formatLabel('IPs', options.allowedIp ? options.allowedIp.join(', ') : 'any'));
              print(formatWarning('Re-run with --yes to mint the key. It is shown once.'));
              return;
            }
            const minted = await mintOperatorKey({
              allowedIps: options.allowedIp,
              expiresInDays: options.expiresInDays,
              label: options.label,
            });
            if (wantsJson(command)) {
              printJson(minted);
              return;
            }
            print(formatSuccess(`Minted operator key ${minted.id}`));
            print(formatLabel('Organization', minted.organizationId));
            if (minted.expiresAt) print(formatLabel('Expires', minted.expiresAt));
            print(formatLabel('Key', minted.key));
            print(formatWarning('Store this key now. It will not be shown again.'));
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('list')
        .description('List the operator keys you minted in this organization')
        .option('--json', 'Output as JSON')
        .action(async (_options: unknown, command: Command) => {
          try {
            const keys = await listOperatorKeys();
            if (wantsJson(command)) {
              printJson(keys);
              return;
            }
            if (keys.length === 0) {
              print('No operator keys');
              return;
            }
            for (const key of keys) {
              const state = key.isRevoked ? 'revoked' : 'active';
              print(
                `${key.id}  ${key.label}  …${key.lastFour}  ${state}  last used ${key.lastUsedAt ?? 'never'}`
              );
            }
          } catch (error) {
            handleError(error);
          }
        })
    )
    .addCommand(
      new Command('revoke')
        .description('Revoke a key. The next call with it is refused')
        .argument('<keyId>', 'Operator key id')
        .action(async (keyId: string) => {
          try {
            await revokeOperatorKey(keyId);
            print(formatSuccess(`Revoked operator key ${keyId}`));
          } catch (error) {
            handleError(error);
          }
        })
    );
}
