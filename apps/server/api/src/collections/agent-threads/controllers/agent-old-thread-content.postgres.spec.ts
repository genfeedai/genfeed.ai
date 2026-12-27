import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentThreadsController } from '@api/collections/agent-threads/controllers/agent-threads.controller';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import type { TeammateMentionsService } from '@api/collections/mentions/services/teammate-mentions.service';
import { AgentArtifactReferenceService } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AgentMessageRole,
  IngredientCategory,
  IngredientStatus,
  MemberRole,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/**
 * Somebody keeps the threads they started when they lose a brand. Its messages
 * stay as they were, but the records they link to are read as they are today,
 * so those follow the brands the person has now.
 */
describe.skipIf(!connectionString)('an old thread after losing a brand', () => {
  const raw = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const [org, kept, lost, owner, member] = Array.from({ length: 5 }, () =>
    randomUUID(),
  );
  const [keptImage, lostImage, thread, lostMessage, mixedMessage] = Array.from(
    { length: 5 },
    () => randomUUID(),
  );
  const user = {
    brandId: kept,
    id: member,
    organizationId: org,
    userId: member,
  } as AuthenticatedUser;
  let controller: AgentThreadsController;
  let db: PrismaService;

  const link = (recordId: string, brandId: string) => ({
    brandId,
    kind: 'ingredient',
    organizationId: org,
    recordId,
    serializer: 'ingredient',
  });
  const linkedIds = async (messageId: string) => {
    const { data } = (await runWithTenantContext({ organizationId: org }, () =>
      controller.resolveMessageArtifactReferences(thread, messageId, user),
    )) as { data: Array<{ reference: { recordId: string } }> };
    return data.map(({ reference }) => reference.recordId).sort();
  };
  const setBrands = async (brandIds: string[]) => {
    const { id } = await raw.member.findFirstOrThrow({
      where: { organizationId: org, userId: member },
    });
    await raw.member.update({
      data: { brands: { set: brandIds.map((brand) => ({ id: brand })) } },
      where: { id },
    });
  };

  beforeAll(async () => {
    db = new PrismaService(
      asConfigService({
        get: (key: string) =>
          ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
            key as 'DATABASE_URL' | 'GENFEED_CLOUD'
          ],
        mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
      }),
    );
    await raw.user.createMany({
      data: [owner, member].map((id) => ({ handle: id, id })),
    });
    await raw.organization.create({
      data: { id: org, label: org, slug: org, userId: owner },
    });
    await raw.brand.createMany({
      data: [kept, lost].map((id) => ({
        id,
        label: id,
        organizationId: org,
        slug: id,
        userId: owner,
      })),
    });
    // Roles are shared reference rows: upserted, never deleted.
    const role = await raw.role.upsert({
      create: { key: MemberRole.CREATOR, label: MemberRole.CREATOR },
      update: {},
      where: { key: MemberRole.CREATOR },
    });
    await raw.member.create({
      data: {
        brands: { connect: [{ id: kept }, { id: lost }] },
        currentBrandId: kept,
        organizationId: org,
        roleId: role.id,
        roleKey: MemberRole.CREATOR,
        userId: member,
      },
    });
    await raw.ingredient.createMany({
      data: [
        { brandId: kept, id: keptImage },
        { brandId: lost, id: lostImage },
      ].map((image) => ({
        ...image,
        category: IngredientCategory.IMAGE,
        organizationId: org,
        status: IngredientStatus.GENERATED,
        userId: owner,
      })),
    });
    await raw.agentThread.create({
      data: { brandId: lost, id: thread, organizationId: org, userId: member },
    });
    await raw.agentMessage.createMany({
      data: [
        {
          artifactReferences: [link(lostImage, lost)],
          brandId: lost,
          id: lostMessage,
        },
        {
          artifactReferences: [link(keptImage, kept), link(lostImage, lost)],
          id: mixedMessage,
        },
      ].map((message) => ({
        ...message,
        content: 'Here you go',
        organizationId: org,
        role: AgentMessageRole.ASSISTANT,
        threadId: thread,
        userId: member,
      })),
    });
    const logger = createMockLogger();
    const unused = {} as never;
    controller = new AgentThreadsController(
      unused,
      new AgentThreadAccessService(db, new BrandAccessService(db)),
      unused,
      new AgentMessagesService(
        db,
        logger,
        new AgentArtifactReferenceService(db),
      ),
      {
        attachMentions: async (_org: string, docs: unknown[]) => docs,
      } as unknown as TeammateMentionsService,
      unused,
      logger,
      unused,
    );
  });

  beforeEach(() => {
    // The unit setup unstubs env after every test; brand limits are Cloud only.
    vi.stubEnv('GENFEED_CLOUD', '1');
  });

  afterAll(async () => {
    await raw.agentMessage.deleteMany({ where: { organizationId: org } });
    await raw.agentThread.deleteMany({ where: { organizationId: org } });
    await raw.ingredient.deleteMany({ where: { organizationId: org } });
    await raw.member.deleteMany({ where: { organizationId: org } });
    await raw.brand.deleteMany({ where: { organizationId: org } });
    await raw.organization.deleteMany({ where: { id: org } });
    await raw.user.deleteMany({ where: { id: { in: [owner, member] } } });
    await raw.$disconnect();
    await db.$disconnect();
  });

  it('opens every linked record while they have the brand', async () => {
    await expect(linkedIds(lostMessage)).resolves.toEqual([lostImage]);
    await expect(linkedIds(mixedMessage)).resolves.toEqual(
      [keptImage, lostImage].sort(),
    );
  });

  it.each([
    ['without that brand', [kept], [keptImage]],
    ['without any brand', [], []],
  ])('keeps the messages but not its records, %s', async (_name, has, sees) => {
    await setBrands(has);

    await expect(linkedIds(lostMessage)).resolves.toEqual([]);
    await expect(linkedIds(mixedMessage)).resolves.toEqual(sees);
    const page = await runWithTenantContext({ organizationId: org }, () =>
      controller.getMessages({} as never, thread, user),
    );
    expect(
      (page.data as Array<{ id: string }>).map(({ id }) => id).sort(),
    ).toEqual([lostMessage, mixedMessage].sort());
  });
});
