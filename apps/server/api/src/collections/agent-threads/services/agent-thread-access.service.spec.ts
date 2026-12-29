import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { AgentThreadAccessRow } from '@api/collections/agent-threads/interfaces/agent-thread-access.interface';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import {
  type BrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const user = {
  id: 'user-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as AuthenticatedUser;

const readLimit = async (limit: BrandLimit | undefined, reader = user) =>
  (
    await accessFor(limit).resolveRecordReach(reader, {
      historyBrandIds: undefined,
      thread: { organizationId: 'org-1' } as AgentThreadAccessRow,
      userId: 'user-1',
    })
  ).contentLimit;

function accessFor(limit: BrandLimit | undefined) {
  return new AgentThreadAccessService(asPrismaService({}), {
    memberBrandLimit: async () => limit,
  } as unknown as BrandAccessService);
}

describe('AgentThreadAccessService.resolveRecordReach', () => {
  it('sets no limit for somebody who sees every brand', async () => {
    await expect(readLimit(undefined)).resolves.toBeUndefined();
    await expect(
      readLimit({ brandIds: ['brand-1'] }, { ...user, isSuperAdmin: true }),
    ).resolves.toBeUndefined();
  });

  it.each([[['brand-1']], [[]]])(
    'holds a member to the brands they have now: %j',
    async (brandIds) => {
      await expect(readLimit({ brandIds })).resolves.toEqual({ brandIds });
    },
  );

  it('never widens the limit already on the request', async () => {
    const read = (limit: BrandLimit | undefined) =>
      runWithBrandLimit(['brand-1', 'brand-2'], () => readLimit(limit));

    await expect(read({ brandIds: ['brand-2', 'brand-3'] })).resolves.toEqual({
      brandIds: ['brand-2'],
    });
    await expect(read(undefined)).resolves.toMatchObject({
      brandIds: ['brand-1', 'brand-2'],
    });
  });
});
