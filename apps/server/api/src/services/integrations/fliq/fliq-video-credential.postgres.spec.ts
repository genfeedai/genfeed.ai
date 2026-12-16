import { randomUUID } from 'node:crypto';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { byokCredentialId } from '@api/services/byok/byok-credential-id.util';
import { ByokProvider } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  assertFliqKeyMutable,
  bindFliqVideoCredential,
  fliqPollingKey,
} from './fliq-video-credential';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)('Fliq credential ownership', () => {
  const db = connectionString
    ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
    : null;
  afterAll(async () => db?.$disconnect());

  it('protects pending and recoverable outputs and releases the key on completion', async () => {
    if (!db) throw new Error('An isolated PostgreSQL database is required');
    const rollback = new Error('Rollback credential test');
    await expect(
      db.$transaction(
        async (tx) => {
          const org = randomUUID();
          const user = await tx.user.create({ data: { handle: org } });
          await tx.organization.create({
            data: { id: org, label: org, slug: org, userId: user.id },
          });
          const apiKey = randomUUID();
          const fliq = {
            apiKey: EncryptionUtil.encrypt(apiKey),
            isEnabled: true,
          };
          await tx.organizationSetting.create({
            data: { organizationId: org, byokKeys: { fliq } },
          });
          const video = await tx.ingredient.create({
            data: {
              organizationId: org,
              category: 'VIDEO',
              status: 'PROCESSING',
            },
          });
          await assertFliqKeyMutable(tx, org);
          await expect(
            bindFliqVideoCredential(tx, org, [video.id], randomUUID()),
          ).rejects.toThrow('Fliq key changed');
          await bindFliqVideoCredential(tx, org, [video.id], apiKey);
          const where = { id: video.id, organizationId: org };
          const { generationProvider } = await tx.ingredient.findFirstOrThrow({
            where,
            select: { generationProvider: true },
          });
          const credentialId = byokCredentialId(org, ByokProvider.FLIQ, fliq);
          expect(generationProvider).toEqual({
            provider: 'fliq',
            credentialId,
          });
          const owner = { credentialId, apiKey };
          expect(fliqPollingKey(generationProvider, owner)).toBe(apiKey);
          expect(
            fliqPollingKey(generationProvider, {
              credentialId: randomUUID(),
              apiKey: randomUUID(),
            }),
          ).toBeUndefined();
          expect(fliqPollingKey(generationProvider, undefined)).toBeUndefined();
          await assertFliqKeyMutable(tx, randomUUID());
          await expect(assertFliqKeyMutable(tx, org)).rejects.toThrow(
            'pending Fliq videos',
          );
          await tx.ingredient.update({
            where,
            data: {
              status: 'FAILED',
              generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
            },
          });
          await expect(assertFliqKeyMutable(tx, org)).rejects.toThrow(
            'pending Fliq videos',
          );
          await tx.ingredient.update({ where, data: { status: 'GENERATED' } });
          await assertFliqKeyMutable(tx, org);
          throw rollback;
        },
        { isolationLevel: 'Serializable' },
      ),
    ).rejects.toBe(rollback);
  });
});
