import { XMentionAccountsService } from '@api/collections/platform-settings/services/x-mention-accounts.service';
import { toPrismaCredentialPlatform } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

const X = toPrismaCredentialPlatform('twitter');

const connected = {
  externalHandle: 'GenfeedAI',
  externalId: '42',
  externalName: 'Genfeed',
  id: 'cred-own',
  isConnected: true,
  isDeleted: false,
  organizationId: 'org-own',
  platform: X,
};

type Row = { [TKey in keyof typeof connected]: unknown };

/** Filters like the database, so each test reads what comes back. */
function setup(rows: Row[]) {
  const matches = (where: Record<string, unknown>) =>
    rows.filter((row) =>
      Object.entries(where).every(([key, expected]) => {
        const actual = row[key as keyof Row];
        return expected && typeof expected === 'object' && 'not' in expected
          ? actual !== expected.not
          : actual === expected;
      }),
    );
  return new XMentionAccountsService(
    asPrismaService({
      credential: {
        findFirst: async (args: { where: Record<string, unknown> }) =>
          matches(args.where)[0] ?? null,
        findMany: async (args: { where: Record<string, unknown> }) =>
          matches(args.where),
      },
    }),
  );
}

const unusable: Array<[string, Row]> = [
  ['in another organization', { ...connected, organizationId: 'org-other' }],
  ['that is disconnected', { ...connected, isConnected: false }],
  ['that was deleted', { ...connected, isDeleted: true }],
  ['without an X account id', { ...connected, externalId: null }],
  [
    'on another platform',
    { ...connected, platform: toPrismaCredentialPlatform('linkedin') },
  ],
];

describe('XMentionAccountsService', () => {
  it('offers the connected X accounts of the organization by handle', async () => {
    await expect(setup([connected]).list('org-own')).resolves.toEqual({
      accounts: [{ credentialId: 'cred-own', label: '@GenfeedAI' }],
      id: 'x-mention-accounts',
    });
  });

  it('accepts a connected X account of the organization', async () => {
    await expect(
      setup([connected]).isSelectable('org-own', 'cred-own'),
    ).resolves.toBe(true);
  });

  it.each(unusable)(
    'neither offers nor accepts an account %s',
    async (_name, row) => {
      const service = setup([row]);

      await expect(service.list('org-own')).resolves.toMatchObject({
        accounts: [],
      });
      await expect(service.isSelectable('org-own', 'cred-own')).resolves.toBe(
        false,
      );
    },
  );
});
