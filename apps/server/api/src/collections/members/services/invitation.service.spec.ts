import { createHash } from 'node:crypto';
import { InvitationService } from '@api/collections/members/services/invitation.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { ChannelDispatchInput } from '@api/services/activity-recording/activity-recording.types';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ConflictException, GoneException } from '@nestjs/common';

const now = new Date('2026-06-23T12:00:00.000Z');
const orgId = 'org_123';
const userId = 'user_123';
const roleId = 'role_user';
const roleKey = 'member';
const memberId = 'member_123';

type MockFn = ReturnType<typeof vi.fn>;

interface MockPrisma {
  warmupAccount: { findFirst: MockFn };
  brand: { findFirst: MockFn; findMany: MockFn };
  $queryRaw: MockFn;
  $transaction: MockFn;
  invitation: {
    count: MockFn;
    create: MockFn;
    findMany: MockFn;
    findFirst: MockFn;
    findUnique: MockFn;
    update: MockFn;
    updateMany: MockFn;
  };
  member: {
    count: MockFn;
    create: MockFn;
    findFirst: MockFn;
    update: MockFn;
  };
  organization: {
    findFirst: MockFn;
  };
  role: {
    findFirst: MockFn;
  };
  setting: {
    create: MockFn;
  };
  user: {
    create: MockFn;
    findFirst: MockFn;
    update: MockFn;
  };
}

interface InvitationRow {
  acceptedAt: Date | null;
  acceptedByUserId: string | null;
  brandIds: string[];
  createdAt: Date;
  email: string;
  expiresAt: Date;
  firstName: string | null;
  id: string;
  invitedByUserId: string;
  isDeleted: boolean;
  lastName: string | null;
  organization?: { label: string } | null;
  organizationId: string;
  redirectUrl: string | null;
  revokedAt: Date | null;
  roleId: string;
  roleKey: string;
  status: string;
  tokenHash: string;
  updatedAt: Date;
}

interface UserRow {
  email: string;
  id: string;
  isDeleted: boolean;
  isInvited: boolean;
}

interface MemberRow {
  id: string;
  isActive: boolean;
  isDeleted: boolean;
  organizationId: string;
  roleId: string;
  roleKey: string;
  userId: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function makeInvitation(overrides: Partial<InvitationRow> = {}): InvitationRow {
  return {
    acceptedAt: null,
    acceptedByUserId: null,
    brandIds: [],
    createdAt: now,
    email: 'new@example.com',
    expiresAt: new Date('2026-06-30T12:00:00.000Z'),
    firstName: 'New',
    id: 'inv_123',
    invitedByUserId: userId,
    isDeleted: false,
    lastName: 'User',
    organization: { label: 'Acme' },
    organizationId: orgId,
    redirectUrl: null,
    revokedAt: null,
    roleId,
    roleKey,
    status: 'pending',
    tokenHash: hashToken('token-123'),
    updatedAt: now,
    ...overrides,
  };
}

function makeUser(overrides: Partial<UserRow> = {}): UserRow {
  return {
    email: 'new@example.com',
    id: userId,
    isDeleted: false,
    isInvited: true,
    ...overrides,
  };
}

function makeMember(overrides: Partial<MemberRow> = {}): MemberRow {
  return {
    id: memberId,
    isActive: false,
    isDeleted: false,
    organizationId: orgId,
    roleId,
    roleKey,
    userId,
    ...overrides,
  };
}

function buildPrisma(): MockPrisma {
  const prisma: MockPrisma = {
    warmupAccount: { findFirst: vi.fn().mockResolvedValue(null) },
    brand: {
      findFirst: vi.fn().mockResolvedValue({ id: 'brand_default_123' }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    // The hosted seat check reads the plan here: one with free seats.
    $queryRaw: vi
      .fn()
      .mockResolvedValue([{ seatsLimit: 5, subscriptionTier: 'pro' }]),
    $transaction: vi.fn(),
    invitation: {
      count: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    member: {
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    organization: {
      findFirst: vi.fn(),
    },
    role: {
      findFirst: vi.fn(),
    },
    setting: {
      create: vi.fn(),
    },
    user: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  };

  prisma.$transaction.mockImplementation(
    async (callback: (tx: MockPrisma) => Promise<unknown>) => callback(prisma),
  );

  return prisma;
}

function emailRecorder(
  send: (to: string, subject: string, html: string) => unknown,
) {
  // The service dispatches the invitation through the outbox; the adapter
  // exposes the rendered email the way the assertions read it.
  return {
    dispatch: vi.fn(async (input: ChannelDispatchInput) => {
      const payload = input.messages[0]?.message.payload as {
        html: string;
        subject: string;
        to: string;
      };
      await send(payload.to, payload.subject, payload.html);
    }),
  };
}

function buildService(prisma = buildPrisma()) {
  const configService = asConfigService({
    apiUrl: 'https://api.public.test',
    get: vi.fn((key: string) => {
      if (key === 'GENFEEDAI_API_URL') {
        return 'http://api.internal.test:3010';
      }
      if (key === 'GENFEEDAI_APP_URL') {
        return 'https://app.test';
      }
      return undefined;
    }),
  });

  const sendEmail = vi.fn().mockResolvedValue(undefined);
  const notificationsService = { sendEmail };
  const activityRecorder = emailRecorder(sendEmail);
  const accessBootstrapCacheService = {
    invalidateForUser: vi.fn().mockResolvedValue(undefined),
  };

  const logger = createMockLogger();

  return {
    accessBootstrapCacheService,
    configService,
    logger,
    notificationsService,
    prisma,
    service: new InvitationService(
      asPrismaService(prisma),
      configService,
      activityRecorder as unknown as ActivityRecorderService,
      logger,
      accessBootstrapCacheService as unknown as AccessBootstrapCacheService,
    ),
  };
}

function matchesRow(row: object, where: object): boolean {
  return Object.entries(where).every(
    ([key, expected]) => Reflect.get(row, key) === expected,
  );
}

function buildAcceptanceFixture() {
  const fixture = buildService();
  const invitation = makeInvitation();
  const otherInvitation = makeInvitation({
    email: 'other@example.com',
    id: 'inv_other',
    organizationId: 'org_other',
    tokenHash: hashToken('token-other'),
  });
  const member = makeMember();
  const otherMember = makeMember({
    id: 'member_other',
    organizationId: 'org_other',
  });
  const invitations = [invitation, otherInvitation];
  const members = [member, otherMember];
  const { prisma } = fixture;

  prisma.invitation.findUnique.mockImplementation(
    async ({
      where,
    }: Parameters<PrismaService['invitation']['findUnique']>[0]) => {
      const row = invitations.find((candidate) => matchesRow(candidate, where));
      return row ? { ...row } : null;
    },
  );
  prisma.invitation.findFirst.mockImplementation(
    async ({
      where,
    }: NonNullable<Parameters<PrismaService['invitation']['findFirst']>[0]>) =>
      invitations.find((candidate) => matchesRow(candidate, where ?? {})) ??
      null,
  );
  prisma.invitation.updateMany.mockImplementation(
    async ({
      data,
      where,
    }: Parameters<PrismaService['invitation']['updateMany']>[0]) => {
      const rows = invitations.filter((candidate) =>
        matchesRow(candidate, where ?? {}),
      );
      for (const row of rows) Object.assign(row, data);
      return { count: rows.length };
    },
  );
  prisma.invitation.update.mockImplementation(
    async ({
      data,
      where,
    }: Parameters<PrismaService['invitation']['update']>[0]) => {
      const row = invitations.find((candidate) => matchesRow(candidate, where));
      if (!row) throw new Error('Record not found');
      Object.assign(row, data);
      return { ...row };
    },
  );
  prisma.user.findFirst.mockResolvedValue(makeUser());
  prisma.user.update.mockResolvedValue(makeUser({ isInvited: false }));
  prisma.member.findFirst.mockImplementation(
    async ({
      where,
    }: NonNullable<Parameters<PrismaService['member']['findFirst']>[0]>) => {
      const row = members.find((candidate) =>
        matchesRow(candidate, where ?? {}),
      );
      return row ? { ...row } : null;
    },
  );
  prisma.member.update.mockImplementation(
    async ({
      data,
      where,
    }: Parameters<PrismaService['member']['update']>[0]) => {
      const row = members.find((candidate) => matchesRow(candidate, where));
      if (!row) throw new Error('Record not found');
      Object.assign(row, data);
      return { ...row };
    },
  );

  return { ...fixture, invitation, member, otherInvitation, otherMember };
}

describe('InvitationService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  describe('invitations without a brand', () => {
    function buildHosted(invitation: Partial<InvitationRow> = {}) {
      vi.stubEnv('GENFEED_CLOUD', 'true');
      const built = buildService();
      const { prisma } = built;
      prisma.organization.findFirst.mockResolvedValue({
        id: orgId,
        label: 'Acme',
      });
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.invitation.updateMany.mockResolvedValue({ count: 1 });
      prisma.invitation.findFirst.mockResolvedValue(makeInvitation(invitation));
      prisma.invitation.create.mockImplementation((args: unknown) =>
        Promise.resolve(
          makeInvitation((args as { data: Partial<InvitationRow> }).data),
        ),
      );
      return built;
    }

    const create = (service: InvitationService, brandIds?: string[]) =>
      service.createInvitation({
        brandIds,
        email: 'new@example.com',
        invitedByUserId: userId,
        organizationId: orgId,
      });

    const resend = (service: InvitationService, brandIds?: string[]) =>
      service.resendInvitation({
        brandIds,
        invitationId: 'inv_123',
        invitedByUserId: userId,
        organizationId: orgId,
      });

    it.each(['member', 'user', 'creator', 'analytics'])(
      'is refused for the %s role',
      async (key) => {
        const { notificationsService, prisma, service } = buildHosted();
        prisma.role.findFirst.mockResolvedValue({ id: roleId, key });

        await expect(create(service)).rejects.toMatchObject({
          response: { detail: 'Pick at least one brand for this role' },
          status: 400,
        });
        expect(prisma.invitation.create).not.toHaveBeenCalled();
        expect(notificationsService.sendEmail).not.toHaveBeenCalled();
      },
    );

    it.each(['owner', 'admin'])(
      'is sent for the %s role, which reaches every brand',
      async (key) => {
        const { prisma, service } = buildHosted();
        prisma.role.findFirst.mockResolvedValue({ id: roleId, key });

        await expect(create(service)).resolves.toMatchObject({ roleKey: key });
      },
    );

    it('is sent while the organization has no brand to give', async () => {
      const { prisma, service } = buildHosted();
      prisma.role.findFirst.mockResolvedValue({ id: roleId, key: 'user' });
      prisma.brand.findFirst.mockResolvedValue(null);

      await expect(create(service)).resolves.toMatchObject({ brandIds: [] });
    });

    it('is sent when self-hosted, where assignments are ignored', async () => {
      const { prisma, service } = buildHosted();
      vi.stubEnv('GENFEED_CLOUD', 'false');
      prisma.role.findFirst.mockResolvedValue({ id: roleId, key: 'user' });

      await expect(create(service)).resolves.toMatchObject({ brandIds: [] });
    });

    it.each([
      ['also gives another brand', ['brand_a', 'brand_b']],
      ['gives every brand', []],
    ])(
      'is left alone by a caller limited to one brand when it %s',
      async (_case, brandIds) => {
        const { prisma, service } = buildHosted();
        prisma.invitation.findFirst.mockResolvedValue(
          makeInvitation({ brandIds }),
        );
        const limited = <T>(work: () => T) =>
          runWithBrandLimit(['brand_a'], work);

        await expect(
          limited(() => service.revokeInvitation('inv_123', orgId)),
        ).rejects.toThrow('Invitation not found');
        await expect(limited(() => resend(service))).rejects.toThrow(
          'Invitation not found',
        );
        expect(prisma.invitation.update).not.toHaveBeenCalled();
        expect(prisma.invitation.updateMany).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['also gives another brand', ['brand_a', 'brand_b']],
      ['gives every brand', []],
    ])(
      'is not replaced by a caller limited to one brand when it %s',
      async (_case, brandIds) => {
        const { notificationsService, prisma, service } = buildHosted({
          brandIds,
        });
        prisma.role.findFirst.mockResolvedValue({ id: roleId, key: 'user' });

        await expect(
          runWithBrandLimit(['brand_a'], () => create(service, ['brand_a'])),
        ).rejects.toMatchObject({ status: 409 });
        expect(prisma.invitation.updateMany).not.toHaveBeenCalled();
        expect(prisma.invitation.create).not.toHaveBeenCalled();
        expect(notificationsService.sendEmail).not.toHaveBeenCalled();
      },
    );

    it('is replaced by a limited caller who has all of its brands', async () => {
      const { prisma, service } = buildHosted({ brandIds: ['brand_a'] });
      prisma.role.findFirst.mockResolvedValue({ id: roleId, key: 'user' });

      await expect(
        runWithBrandLimit(['brand_a'], () => create(service, ['brand_a'])),
      ).resolves.toMatchObject({ brandIds: ['brand_a'] });
      expect(prisma.invitation.updateMany).toHaveBeenCalled();
    });

    it('is replaced by an owner or admin whatever brands it gives', async () => {
      const { prisma, service } = buildHosted({ brandIds: ['brand_b'] });
      prisma.role.findFirst.mockResolvedValue({ id: roleId, key: 'user' });

      await expect(create(service, ['brand_a'])).resolves.toMatchObject({
        brandIds: ['brand_a'],
      });
    });

    it('is not delivered again, and keeps its link', async () => {
      const { notificationsService, prisma, service } = buildHosted();

      await expect(resend(service)).rejects.toMatchObject({
        response: {
          detail:
            'This invitation has no brand. Invite this person again and pick at least one.',
        },
        status: 400,
      });
      expect(prisma.invitation.updateMany).not.toHaveBeenCalled();
      expect(notificationsService.sendEmail).not.toHaveBeenCalled();
    });

    it('takes the brands the caller supplies when resent', async () => {
      const { prisma, service } = buildHosted();

      await expect(resend(service, ['brand_a'])).resolves.toMatchObject({
        brandIds: ['brand_a'],
      });
      expect(prisma.invitation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ brandIds: ['brand_a'] }),
        }),
      );
    });

    it('keeps the brands it already grants when resent', async () => {
      const { service } = buildHosted({ brandIds: ['brand_b'] });

      await expect(resend(service, ['brand_a'])).resolves.toMatchObject({
        brandIds: ['brand_b'],
      });
    });
  });

  describe('createInvitation', () => {
    it('creates a hashed invitation token and sends an accept email', async () => {
      const { notificationsService, prisma, service } = buildService();
      prisma.role.findFirst.mockResolvedValue({ id: roleId, key: roleKey });
      prisma.organization.findFirst.mockResolvedValue({
        id: orgId,
        label: 'Acme',
      });
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.invitation.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });
      prisma.invitation.create.mockImplementation((args: unknown) => {
        const data = (args as { data: Partial<InvitationRow> }).data;
        return Promise.resolve(makeInvitation(data));
      });

      const result = await service.createInvitation({
        brandIds: ['brand_a', 'brand_a', 'brand_b'],
        email: 'NEW@Example.COM',
        firstName: 'New',
        invitedByUserId: userId,
        lastName: 'User',
        organizationId: orgId,
      });

      expect(prisma.invitation.updateMany).toHaveBeenCalledWith({
        data: { isDeleted: true, revokedAt: now, status: 'canceled' },
        where: {
          acceptedAt: null,
          email: 'new@example.com',
          isDeleted: false,
          organizationId: orgId,
          revokedAt: null,
        },
      });
      expect(prisma.invitation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          brandIds: ['brand_a', 'brand_b'],
          email: 'new@example.com',
          invitedByUserId: userId,
          organizationId: orgId,
          roleId,
          roleKey,
          status: 'pending',
          tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
      });
      expect(notificationsService.sendEmail).toHaveBeenCalledWith(
        'new@example.com',
        "You're invited to Acme",
        expect.stringContaining(
          'https://api.public.test/v1/accept-invitation?token=',
        ),
      );
      expect(result).toMatchObject({
        email: 'new@example.com',
        organizationId: orgId,
        roleId,
        status: 'delivered',
      });
    });

    it('rejects invitations for users already active in the organization', async () => {
      const { prisma, service } = buildService();
      prisma.role.findFirst.mockResolvedValue({ id: roleId, key: roleKey });
      prisma.organization.findFirst.mockResolvedValue({
        id: orgId,
        label: 'Acme',
      });
      prisma.user.findFirst.mockResolvedValue(makeUser({ isInvited: false }));
      prisma.member.findFirst.mockResolvedValue(makeMember({ isActive: true }));

      await expect(
        service.createInvitation({
          email: 'new@example.com',
          invitedByUserId: userId,
          organizationId: orgId,
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(prisma.invitation.create).not.toHaveBeenCalled();
    });

    // #2715 — the invitee is a third party with no account and no relationship
    // to this log sink, and the delivery-failure branch is the one most likely
    // to be shipped to an aggregator, retained, and read widely.
    it('redacts the invitee email to its domain when delivery fails', async () => {
      const { logger, notificationsService, prisma, service } = buildService();
      prisma.role.findFirst.mockResolvedValue({ id: roleId, key: roleKey });
      prisma.organization.findFirst.mockResolvedValue({
        id: orgId,
        label: 'Acme',
      });
      prisma.brand.findMany.mockResolvedValue([{ id: 'brand_a' }]);
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.invitation.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });
      prisma.invitation.create.mockImplementation((args: unknown) => {
        const data = (args as { data: Partial<InvitationRow> }).data;
        return Promise.resolve(makeInvitation(data));
      });

      const deliveryError = new Error('smtp unavailable');
      const sendEmail = notificationsService.sendEmail as unknown as MockFn;
      sendEmail.mockRejectedValue(deliveryError);
      const errorLog = logger.error as unknown as MockFn;

      // A delivery failure must stay non-fatal — the invitation row is committed.
      const result = await service.createInvitation({
        brandIds: ['brand_a'],
        email: 'invitee@example.com',
        invitedByUserId: userId,
        organizationId: orgId,
      });

      expect(result.status).toBe('delivery-failed');
      expect(errorLog).toHaveBeenCalledWith(
        'Failed to send invitation email',
        deliveryError,
        {
          emailDomain: 'example.com',
          invitationId: 'inv_123',
          organizationId: orgId,
          service: 'InvitationService',
        },
      );
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain(
        'invitee@example.com',
      );
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain('invitee');
      expect(prisma.invitation.updateMany).toHaveBeenLastCalledWith({
        data: {
          status: 'delivery-failed',
          updatedAt: now,
        },
        where: {
          acceptedAt: null,
          id: 'inv_123',
          isDeleted: false,
          organizationId: orgId,
          revokedAt: null,
          tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        },
      });
    });
  });

  describe('listInvitations', () => {
    it('filters by pending status and pages in SQL', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findMany.mockResolvedValue([makeInvitation()]);
      prisma.invitation.count.mockResolvedValue(41);
      const where = {
        acceptedAt: null,
        expiresAt: { gt: now },
        isDeleted: false,
        organizationId: orgId,
        revokedAt: null,
        status: 'pending',
      };

      const result = await service.listInvitations(orgId, 'pending', {
        limit: 20,
        page: 2,
      });

      expect(prisma.invitation.findMany).toHaveBeenCalledWith({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 20,
        take: 20,
        where,
      });
      expect(prisma.invitation.count).toHaveBeenCalledWith({ where });
      expect(result).toMatchObject({
        hasNextPage: true,
        limit: 20,
        page: 2,
        totalDocs: 41,
        totalPages: 3,
      });
      expect(result.docs).toEqual([
        expect.objectContaining({
          id: 'inv_123',
          status: 'pending',
        }),
      ]);
    });

    it('returns the first page of all invitations when no status filter is provided', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findMany.mockResolvedValue([makeInvitation()]);
      prisma.invitation.count.mockResolvedValue(1);

      await service.listInvitations(orgId, undefined, { limit: 20, page: 1 });

      expect(prisma.invitation.findMany).toHaveBeenCalledWith({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
        where: {
          isDeleted: false,
          organizationId: orgId,
        },
      });
    });
  });

  describe('getInvitation', () => {
    it('returns the invitation view without token material', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findFirst.mockResolvedValue(makeInvitation());

      const result = await service.getInvitation('inv_123', orgId);

      expect(prisma.invitation.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'inv_123',
          isDeleted: false,
          organizationId: orgId,
        },
      });
      expect(result).toMatchObject({
        email: 'new@example.com',
        id: 'inv_123',
        status: 'pending',
      });
      expect(result).not.toHaveProperty('tokenHash');
    });

    it('returns not found for missing invitations', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findFirst.mockResolvedValue(null);

      await expect(
        service.getInvitation('missing', orgId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('revokeInvitation', () => {
    it('revokes a pending invitation in the owning organization', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findFirst.mockResolvedValue(makeInvitation());
      prisma.invitation.update.mockResolvedValue(
        makeInvitation({ revokedAt: now }),
      );

      const result = await service.revokeInvitation('inv_123', orgId);

      expect(prisma.invitation.update).toHaveBeenCalledWith({
        data: { revokedAt: now, status: 'canceled' },
        where: { id: 'inv_123', isDeleted: false, organizationId: orgId },
      });
      expect(result.status).toBe('revoked');
    });

    it('returns not found for missing invitations', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findFirst.mockResolvedValue(null);

      await expect(
        service.revokeInvitation('missing', orgId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('resendInvitation', () => {
    it('rotates delivery on the same invitation record', async () => {
      const { notificationsService, prisma, service } = buildService();
      prisma.invitation.findFirst.mockResolvedValue(
        makeInvitation({ brandIds: ['brand_a'], status: 'delivery-failed' }),
      );
      prisma.organization.findFirst.mockResolvedValue({
        id: orgId,
        label: 'Acme',
      });
      prisma.invitation.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 1 });

      const result = await service.resendInvitation({
        invitationId: 'inv_123',
        invitedByUserId: 'user_admin',
        organizationId: orgId,
      });

      expect(result).toMatchObject({
        id: 'inv_123',
        invitedByUserId: 'user_admin',
        status: 'delivered',
      });
      expect(prisma.invitation.create).not.toHaveBeenCalled();
      expect(notificationsService.sendEmail).toHaveBeenCalledOnce();
      expect(prisma.invitation.updateMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          data: expect.objectContaining({
            invitedByUserId: 'user_admin',
            status: 'pending',
          }),
          where: expect.objectContaining({
            id: 'inv_123',
            isDeleted: false,
            organizationId: orgId,
            tokenHash: hashToken('token-123'),
          }),
        }),
      );
      expect(prisma.invitation.updateMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'inv_123',
            isDeleted: false,
            organizationId: orgId,
          }),
        }),
      );
    });

    it('restores the prior token and marks delivery failed when retry transport fails', async () => {
      const { notificationsService, prisma, service } = buildService();
      const invitation = makeInvitation({
        brandIds: ['brand_a'],
        status: 'delivered',
      });
      prisma.invitation.findFirst.mockResolvedValue(invitation);
      prisma.organization.findFirst.mockResolvedValue({
        id: orgId,
        label: 'Acme',
      });
      prisma.invitation.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 1 });
      const sendEmail = notificationsService.sendEmail as unknown as MockFn;
      sendEmail.mockRejectedValue(new Error('smtp unavailable'));

      const result = await service.resendInvitation({
        invitationId: 'inv_123',
        invitedByUserId: 'user_admin',
        organizationId: orgId,
      });

      expect(result).toMatchObject({
        id: 'inv_123',
        status: 'delivery-failed',
      });
      expect(prisma.invitation.updateMany).toHaveBeenLastCalledWith({
        data: {
          expiresAt: invitation.expiresAt,
          status: 'delivery-failed',
          tokenHash: invitation.tokenHash,
          updatedAt: now,
        },
        where: expect.objectContaining({
          id: 'inv_123',
          isDeleted: false,
          organizationId: orgId,
        }),
      });
    });
  });

  describe('acceptInvitation', () => {
    it.each([null, makeMember({ isActive: false })])(
      'rejects admission after a downgrade with an occupied solo seat (%#)',
      async (member) => {
        vi.stubEnv('GENFEED_CLOUD', '1');
        try {
          const { prisma, service } = buildService();
          Object.assign(prisma, {
            $queryRaw: vi
              .fn()
              .mockResolvedValue([{ seatsLimit: 1, subscriptionTier: 'free' }]),
          });
          Object.assign(prisma.member, { count: vi.fn().mockResolvedValue(1) });
          prisma.invitation.findUnique.mockResolvedValue(makeInvitation());
          prisma.invitation.updateMany.mockResolvedValue({ count: 1 });
          prisma.user.findFirst.mockResolvedValue(makeUser());
          prisma.user.update.mockResolvedValue(makeUser());
          prisma.member.findFirst.mockResolvedValue(member);
          prisma.member.create.mockResolvedValue(
            makeMember({ isActive: true }),
          );
          prisma.member.update.mockResolvedValue(
            makeMember({ isActive: true }),
          );
          prisma.invitation.update.mockResolvedValue(
            makeInvitation({ acceptedAt: new Date() }),
          );
          await expect(
            service.acceptInvitation('token-123'),
          ).rejects.toMatchObject({
            response: {
              code: 'PLAN_LIMIT_EXCEEDED',
              meta: { limit: 1, resource: 'seats' },
            },
          });
        } finally {
          vi.unstubAllEnvs();
        }
      },
    );

    it('reads invitations only from their owning organization', async () => {
      const { otherInvitation, service } = buildAcceptanceFixture();

      await expect(
        service.getInvitation('inv_123', orgId),
      ).resolves.toMatchObject({
        id: 'inv_123',
        organizationId: orgId,
      });
      await expect(
        service.getInvitation(otherInvitation.id, orgId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('accepts only the token organization invitation and membership', async () => {
      const fixture = buildAcceptanceFixture();
      const otherInvitationBefore = { ...fixture.otherInvitation };
      const otherMemberBefore = { ...fixture.otherMember };

      await expect(
        fixture.service.acceptInvitation('token-123'),
      ).resolves.toMatchObject({
        memberId,
        organizationId: orgId,
        userId,
      });

      expect(fixture.invitation.acceptedByUserId).toBe(userId);
      expect(fixture.invitation.acceptedAt).toEqual(now);
      expect(fixture.member.isActive).toBe(true);
      expect(fixture.otherInvitation).toEqual(otherInvitationBefore);
      expect(fixture.otherMember).toEqual(otherMemberBefore);
    });

    it('refuses to consume an invitation that changed organization after token discovery', async () => {
      const fixture = buildAcceptanceFixture();
      const invitationSnapshot = { ...fixture.invitation };
      fixture.invitation.organizationId =
        fixture.otherInvitation.organizationId;
      fixture.prisma.invitation.findUnique.mockResolvedValueOnce(
        invitationSnapshot,
      );

      await expect(
        fixture.service.acceptInvitation('token-123'),
      ).rejects.toBeInstanceOf(GoneException);

      expect(fixture.invitation.acceptedAt).toBeNull();
      expect(fixture.prisma.user.update).not.toHaveBeenCalled();
      expect(fixture.prisma.member.update).not.toHaveBeenCalled();
      expect(
        fixture.accessBootstrapCacheService.invalidateForUser,
      ).not.toHaveBeenCalled();
    });

    it.each([
      {
        label: 'organization changes',
        change: { organizationId: 'org_other' },
      },
      { label: 'row is deleted', change: { isDeleted: true } },
    ])(
      'refuses the final invitation write when its $label',
      async ({ change }) => {
        const fixture = buildAcceptanceFixture();
        fixture.prisma.warmupAccount.findFirst.mockImplementationOnce(
          async () => {
            Object.assign(fixture.invitation, change);
            return null;
          },
        );

        await expect(
          fixture.service.acceptInvitation('token-123'),
        ).rejects.toThrow('Record not found');

        expect(fixture.invitation.acceptedByUserId).toBeNull();
        expect(fixture.otherInvitation.acceptedByUserId).toBeNull();
        expect(
          fixture.accessBootstrapCacheService.invalidateForUser,
        ).not.toHaveBeenCalled();
      },
    );

    it.each([
      {
        label: 'organization changes',
        change: { organizationId: 'org_other' },
      },
      { label: 'row is deleted', change: { isDeleted: true } },
    ])('refuses member reactivation when its $label', async ({ change }) => {
      const fixture = buildAcceptanceFixture();
      const memberSnapshot = { ...fixture.member };
      fixture.prisma.member.findFirst.mockImplementationOnce(async () => {
        Object.assign(fixture.member, change);
        return memberSnapshot;
      });

      await expect(
        fixture.service.acceptInvitation('token-123'),
      ).rejects.toThrow('Record not found');

      expect(fixture.member.isActive).toBe(false);
      expect(fixture.otherMember.isActive).toBe(false);
      expect(fixture.prisma.invitation.update).not.toHaveBeenCalled();
      expect(
        fixture.accessBootstrapCacheService.invalidateForUser,
      ).not.toHaveBeenCalled();
    });

    it('accepts an invitation for an existing invited user and activates their member row', async () => {
      const { accessBootstrapCacheService, prisma, service } = buildService();
      const invitation = makeInvitation({ tokenHash: hashToken('token-123') });
      const inactiveMember = makeMember({ isActive: false });
      const acceptedAt = new Date('2026-06-23T12:00:00.000Z');

      prisma.invitation.findUnique.mockResolvedValue(invitation);
      prisma.invitation.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.findFirst.mockResolvedValue(makeUser());
      prisma.user.update.mockResolvedValue(makeUser({ isInvited: false }));
      prisma.member.findFirst.mockResolvedValue(inactiveMember);
      prisma.member.update.mockResolvedValue(
        makeMember({ isActive: true, roleId }),
      );
      prisma.invitation.update.mockResolvedValue(
        makeInvitation({
          acceptedAt,
          acceptedByUserId: userId,
          tokenHash: hashToken('token-123'),
        }),
      );

      let transactionCommitted = false;
      prisma.$transaction.mockImplementationOnce(
        async (callback: (tx: MockPrisma) => Promise<unknown>) => {
          const result = await callback(prisma);
          expect(
            accessBootstrapCacheService.invalidateForUser,
          ).not.toHaveBeenCalled();
          transactionCommitted = true;
          return result;
        },
      );
      accessBootstrapCacheService.invalidateForUser.mockImplementationOnce(
        async () => {
          expect(transactionCommitted).toBe(true);
        },
      );

      const result = await service.acceptInvitation('token-123');

      expect(prisma.invitation.findUnique).toHaveBeenCalledWith({
        include: { organization: { select: { label: true } } },
        where: { tokenHash: hashToken('token-123') },
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        data: {
          emailVerified: true,
          isInvited: false,
          isOnboardingCompleted: true,
          lastUsedOrganizationId: orgId,
        },
        where: { id: userId },
      });
      expect(prisma.member.update).toHaveBeenCalledWith({
        data: {
          brands: { connect: [] },
          isActive: true,
          roleId,
          roleKey,
        },
        where: { id: memberId, isDeleted: false, organizationId: orgId },
      });
      expect(prisma.setting.create).not.toHaveBeenCalled();
      expect(
        accessBootstrapCacheService.invalidateForUser,
      ).toHaveBeenCalledExactlyOnceWith(userId);
      expect(result).toMatchObject({
        memberId,
        organizationId: orgId,
        redirectUrl: 'https://app.test/login?invitation=accepted&org=org_123',
        userId,
      });
    });

    it('moves a reactivated member to the first invited brand that still exists', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(
        makeInvitation({ brandIds: ['brand_b', 'brand_gone'] }),
      );
      prisma.invitation.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.findFirst.mockResolvedValue(makeUser());
      prisma.user.update.mockResolvedValue(makeUser({ isInvited: false }));
      prisma.member.findFirst.mockResolvedValue(
        makeMember({ isActive: false }),
      );
      prisma.brand.findMany.mockResolvedValue([{ id: 'brand_b' }]);
      prisma.member.update.mockResolvedValue(makeMember({ isActive: true }));
      prisma.invitation.update.mockResolvedValue(
        makeInvitation({ acceptedAt: now, acceptedByUserId: userId }),
      );

      await service.acceptInvitation('token-123');

      expect(prisma.member.update).toHaveBeenCalledWith({
        data: expect.objectContaining({
          brands: { connect: [{ id: 'brand_b' }] },
          currentBrandId: 'brand_b',
          isActive: true,
        }),
        where: { id: memberId, isDeleted: false, organizationId: orgId },
      });
    });

    it('creates a user, settings, and active member when no user exists', async () => {
      const { accessBootstrapCacheService, prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(makeInvitation());
      prisma.invitation.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(makeUser({ isInvited: false }));
      prisma.setting.create.mockResolvedValue({ id: 'setting_123' });
      prisma.member.findFirst.mockResolvedValue(null);
      prisma.member.create.mockResolvedValue(makeMember({ isActive: true }));
      prisma.invitation.update.mockResolvedValue(
        makeInvitation({ acceptedAt: now, acceptedByUserId: userId }),
      );

      const result = await service.acceptInvitation('token-123');

      expect(prisma.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          email: 'new@example.com',
          emailVerified: true,
          isInvited: false,
          isOnboardingCompleted: true,
          lastUsedOrganizationId: orgId,
        }),
      });
      expect(prisma.setting.create).toHaveBeenCalledWith({
        data: { userId },
      });
      expect(prisma.brand.findFirst).toHaveBeenCalledWith({
        orderBy: { createdAt: 'asc' },
        select: { id: true },
        where: { isDeleted: false, organizationId: orgId },
      });
      expect(prisma.member.create).toHaveBeenCalledWith({
        data: {
          brands: { connect: [] },
          currentBrandId: 'brand_default_123',
          isActive: true,
          organizationId: orgId,
          roleId,
          roleKey,
          userId,
        },
      });
      expect(result.memberId).toBe(memberId);
      expect(
        accessBootstrapCacheService.invalidateForUser,
      ).toHaveBeenCalledExactlyOnceWith(userId);
    });

    it('gives a new member the invited brands and starts them on the first one', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(
        makeInvitation({ brandIds: ['brand_b', 'brand_a', 'brand_gone'] }),
      );
      prisma.invitation.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(makeUser({ isInvited: false }));
      prisma.setting.create.mockResolvedValue({ id: 'setting_123' });
      prisma.member.findFirst.mockResolvedValue(null);
      // brand_gone was deleted after the invitation went out, so it is not found.
      prisma.brand.findMany.mockResolvedValue([
        { id: 'brand_a' },
        { id: 'brand_b' },
      ]);
      prisma.member.create.mockResolvedValue(makeMember({ isActive: true }));
      prisma.invitation.update.mockResolvedValue(
        makeInvitation({ acceptedAt: now, acceptedByUserId: userId }),
      );

      await service.acceptInvitation('token-123');

      expect(prisma.brand.findMany).toHaveBeenCalledWith({
        orderBy: { createdAt: 'asc' },
        select: { id: true },
        where: {
          id: { in: ['brand_b', 'brand_a', 'brand_gone'] },
          isDeleted: false,
          organizationId: orgId,
        },
      });
      expect(prisma.brand.findFirst).not.toHaveBeenCalled();
      expect(prisma.member.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          brands: { connect: [{ id: 'brand_a' }, { id: 'brand_b' }] },
          currentBrandId: 'brand_a',
        }),
      });
    });

    it('falls back to the default brand when every invited brand is gone', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(
        makeInvitation({ brandIds: ['brand_gone'] }),
      );
      prisma.invitation.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(makeUser({ isInvited: false }));
      prisma.setting.create.mockResolvedValue({ id: 'setting_123' });
      prisma.member.findFirst.mockResolvedValue(null);
      prisma.brand.findMany.mockResolvedValue([]);
      prisma.member.create.mockResolvedValue(makeMember({ isActive: true }));
      prisma.invitation.update.mockResolvedValue(
        makeInvitation({ acceptedAt: now, acceptedByUserId: userId }),
      );

      await service.acceptInvitation('token-123');

      expect(prisma.member.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          brands: { connect: [] },
          currentBrandId: 'brand_default_123',
        }),
      });
    });

    it('does not invalidate bootstrap when the transaction fails after updating membership', async () => {
      const { accessBootstrapCacheService, prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(makeInvitation());
      prisma.invitation.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.findFirst.mockResolvedValue(makeUser());
      prisma.user.update.mockResolvedValue(makeUser({ isInvited: false }));
      prisma.member.findFirst.mockResolvedValue(
        makeMember({ isActive: false }),
      );
      prisma.member.update.mockResolvedValue(makeMember({ isActive: true }));
      prisma.invitation.update.mockRejectedValue(
        new Error('Transaction failed'),
      );

      await expect(service.acceptInvitation('token-123')).rejects.toThrow(
        'Transaction failed',
      );

      expect(prisma.member.update).toHaveBeenCalled();
      expect(
        accessBootstrapCacheService.invalidateForUser,
      ).not.toHaveBeenCalled();
    });

    it('refuses to create a member when the org has no brand, with a 409 rather than a raw 500', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(makeInvitation());
      prisma.invitation.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(makeUser({ isInvited: false }));
      prisma.setting.create.mockResolvedValue({ id: 'setting_123' });
      prisma.member.findFirst.mockResolvedValue(null);
      prisma.brand.findFirst.mockResolvedValue(null);

      // #5295: this used to throw a raw Error, which the global exception
      // filter cannot map to anything but an unhandled 500.
      const rejection = service.acceptInvitation('token-123');
      await expect(rejection).rejects.toBeInstanceOf(ConflictException);
      await expect(rejection).rejects.toThrow(
        `Cannot accept invitation: organization ${orgId} has no brand`,
      );

      expect(prisma.member.create).not.toHaveBeenCalled();
    });

    it('rejects expired invitations', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(
        makeInvitation({ expiresAt: new Date('2026-06-22T12:00:00.000Z') }),
      );

      await expect(
        service.acceptInvitation('token-123'),
      ).rejects.toBeInstanceOf(GoneException);

      expect(prisma.invitation.updateMany).not.toHaveBeenCalled();
    });

    it('rejects revoked invitations', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(
        makeInvitation({ revokedAt: now }),
      );

      await expect(
        service.acceptInvitation('token-123'),
      ).rejects.toBeInstanceOf(GoneException);

      expect(prisma.invitation.updateMany).not.toHaveBeenCalled();
    });

    it('rejects duplicate acceptance without creating another member', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(
        makeInvitation({ acceptedAt: now, acceptedByUserId: userId }),
      );

      await expect(
        service.acceptInvitation('token-123'),
      ).rejects.toBeInstanceOf(GoneException);

      expect(prisma.member.create).not.toHaveBeenCalled();
      expect(prisma.member.update).not.toHaveBeenCalled();
    });

    it('rejects a concurrent consume that already claimed the invitation', async () => {
      const { prisma, service } = buildService();
      prisma.invitation.findUnique.mockResolvedValue(makeInvitation());
      prisma.invitation.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.acceptInvitation('token-123'),
      ).rejects.toBeInstanceOf(GoneException);

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.member.create).not.toHaveBeenCalled();
    });
  });
  describe('createInvitation concurrency', () => {
    it('leaves one pending invitation when two creates for the same email overlap', async () => {
      const { prisma, service } = buildService();
      prisma.role.findFirst.mockResolvedValue({ id: roleId, key: roleKey });
      prisma.organization.findFirst.mockResolvedValue({
        id: orgId,
        label: 'Acme',
      });
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.brand.findMany.mockResolvedValue([{ id: 'brand_a' }]);

      const rows: InvitationRow[] = [];
      const locks = new Map<string, Promise<void>>();
      const yieldToPeers = async () => {
        for (let turn = 0; turn < 5; turn += 1) {
          await Promise.resolve();
        }
      };
      prisma.invitation.updateMany.mockImplementation(
        async (args: { where: Partial<InvitationRow> }) => {
          await yieldToPeers();
          const matching = rows.filter(
            (row) =>
              !row.isDeleted &&
              row.revokedAt === null &&
              row.email === args.where.email,
          );
          for (const row of matching) {
            row.isDeleted = true;
            row.revokedAt = now;
            row.status = 'canceled';
          }
          return { count: matching.length };
        },
      );
      prisma.invitation.create.mockImplementation(
        async (args: { data: Partial<InvitationRow> }) => {
          await yieldToPeers();
          const row = makeInvitation({
            ...args.data,
            id: `inv_${rows.length + 1}`,
          });
          rows.push(row);
          return row;
        },
      );
      // In-memory stand-in for pg_advisory_xact_lock: a second transaction
      // asking for a held key waits until the holder's transaction finishes.
      prisma.$transaction.mockImplementation(
        async (callback: (tx: MockPrisma) => Promise<unknown>) => {
          const releases: Array<() => void> = [];
          const tx = {
            ...prisma,
            $queryRaw: vi.fn(
              async (_sql: TemplateStringsArray, key: string) => {
                while (locks.has(key)) {
                  await locks.get(key);
                }
                let release = () => {};
                locks.set(
                  key,
                  new Promise<void>((resolve) => {
                    release = () => {
                      locks.delete(key);
                      resolve();
                    };
                  }),
                );
                releases.push(release);
                return [];
              },
            ),
          };
          try {
            return await callback(tx);
          } finally {
            for (const release of releases) {
              release();
            }
          }
        },
      );

      const input = {
        brandIds: ['brand_a'],
        email: 'new@example.com',
        invitedByUserId: userId,
        organizationId: orgId,
        sendEmail: false,
      };
      const [first, second] = await Promise.all([
        service.createInvitation(input),
        service.createInvitation(input),
      ]);

      const pending = rows.filter(
        (row) => !row.isDeleted && row.revokedAt === null,
      );
      expect(pending).toHaveLength(1);
      expect(rows).toHaveLength(2);
      expect(pending[0]?.id).toBe(second.id);
      expect(first.id).not.toBe(second.id);
    });
  });
});
