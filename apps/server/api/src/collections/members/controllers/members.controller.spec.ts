import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';

// Stub only the serializer hop — `returnNotFound` stays real so the 404
// convention this suite asserts is the production one, not a test double.
vi.mock(
  '@api/helpers/utils/response/response.util',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/helpers/utils/response/response.util')
    >()),
    serializeCollection: vi.fn((_req, _serializer, data) => data),
    serializeSingle: vi.fn((_req, _serializer, data) => data),
  }),
);

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { MembersController } from '@api/collections/members/controllers/members.controller';
import type { InvitationService } from '@api/collections/members/services/invitation.service';
import type { MembersService } from '@api/collections/members/services/members.service';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { Request } from 'express';

const callerOrgId = testId('org');
const otherOrgId = testId('org', 2);
const callerUserId = testId('user');
// A member of the caller's own organization.
const memberId = testId('member');
const colleagueId = testId('member', 3);
const removedMemberId = testId('member', 4);
// A real, well-formed member id that belongs to `otherOrgId`.
const foreignMemberId = testId('member', 2);

const makeUser = (overrides: Record<string, unknown> = {}): User =>
  ({
    id: 'authProvider-user-1',
    brandId: '',
    isSuperAdmin: false,
    organizationId: callerOrgId,
    userId: callerUserId,
    ...overrides,
  }) as unknown as User;

const makeRequest = (): Request =>
  ({ originalUrl: `/members/${memberId}` }) as unknown as Request;

const person = (firstName: string) => ({
  email: `${firstName.toLowerCase()}@example.com`,
  firstName,
  handle: firstName.toLowerCase(),
  lastName: 'Example',
});

const roster = [
  {
    id: memberId,
    isDeleted: false,
    organizationId: callerOrgId,
    user: person('Dana'),
    userId: callerUserId,
  },
  {
    id: colleagueId,
    isDeleted: false,
    organizationId: callerOrgId,
    user: person('Robin'),
    userId: testId('user', 2),
  },
  {
    id: removedMemberId,
    isDeleted: true,
    organizationId: callerOrgId,
    user: person('Dana'),
    userId: testId('user', 3),
  },
  {
    id: foreignMemberId,
    isDeleted: false,
    organizationId: otherOrgId,
    user: person('Dana'),
    userId: testId('user', 4),
  },
];

type Where = Record<string, unknown>;

/** Applies the Prisma filters this controller sends to an in-memory row. */
function matches(row: Where, where: Where): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'AND') {
      return (expected as Where[]).every((part) => matches(row, part));
    }
    if (key === 'OR') {
      return (expected as Where[]).some((part) => matches(row, part));
    }
    if (typeof expected !== 'object' || expected === null) {
      return row[key] === expected;
    }
    if ('contains' in expected) {
      const filter = expected as { contains: string; mode?: string };
      const fold = (text: string) =>
        filter.mode === 'insensitive' ? text.toLowerCase() : text;
      return fold(String(row[key])).includes(fold(filter.contains));
    }
    return matches(row[key] as Where, expected as Where);
  });
}

function setup() {
  const reads: Where[] = [];
  const membersService = {
    findAll: async (query: { where: Where }) => {
      reads.push(query);
      return { docs: roster.filter((row) => matches(row, query.where)) };
    },
    findOne: async (where: Where) => {
      reads.push(where);
      return roster.find((row) => matches(row, where)) ?? null;
    },
  } as unknown as MembersService;
  const controller = new MembersController(
    membersService,
    {} as InvitationService,
    createMockLogger(),
    brandAccessFixture(),
  );
  const list = async (query: Record<string, unknown> = {}) => {
    const page = (await controller.findAll(
      query as never,
      makeRequest(),
      makeUser(),
    )) as unknown as { docs: { id: string }[] };
    return page.docs.map((member) => member.id);
  };
  return { controller, list, reads };
}

async function expectNotFound(promise: Promise<unknown>): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(HttpException);
  expect((error as HttpException).getStatus()).toBe(HttpStatus.NOT_FOUND);
}

describe('MembersController.findOne — cross-tenant scoping', () => {
  it('returns a member of the caller organization', async () => {
    const { controller } = setup();

    await expect(
      controller.findOne(makeRequest(), makeUser(), memberId),
    ).resolves.toMatchObject({ id: memberId, organizationId: callerOrgId });
  });

  // 404, never 403: a 403 would confirm the id exists in another organization.
  it.each([
    ['belongs to another organization', foreignMemberId],
    ['was removed', removedMemberId],
  ])('returns 404 for a member that %s', async (_case, id) => {
    const { controller } = setup();

    await expectNotFound(controller.findOne(makeRequest(), makeUser(), id));
  });

  it.each([
    ['the session has no organization', { organizationId: '' }, memberId],
    ['the member id is malformed', {}, 'not-an-entity-id'],
  ])('returns 404 without reading when %s', async (_case, session, id) => {
    const { controller, reads } = setup();

    await expectNotFound(
      controller.findOne(makeRequest(), makeUser(session), id),
    );
    expect(reads).toEqual([]);
  });
});

describe('MembersController.findAll — organization roster', () => {
  it('lists the caller organization roster, not the caller own memberships', async () => {
    const { list } = setup();

    expect(await list()).toEqual([memberId, colleagueId]);
  });

  it.each([
    ['first name', ' dana ', [memberId]],
    ['email', 'ROBIN@example', [colleagueId]],
    ['last name', 'example', [memberId, colleagueId]],
    ['nothing', 'nobody', []],
  ])('narrows the roster to a search on %s', async (_case, search, ids) => {
    const { list } = setup();

    expect(await list({ search })).toEqual(ids);
  });

  it('loads identity-only user fields, the role and active brand assignments', async () => {
    const { list, reads } = setup();

    await list();

    expect(reads[0]?.include).toEqual({
      brands: {
        select: { id: true, label: true, slug: true },
        where: { isDeleted: false, organizationId: callerOrgId },
      },
      role: true,
      user: {
        select: {
          avatar: true,
          email: true,
          firstName: true,
          handle: true,
          id: true,
          lastName: true,
        },
      },
    });
  });

  it('fails closed with 404 when the session has no organization', async () => {
    const { controller, reads } = setup();

    await expectNotFound(
      controller.findAll(
        {} as never,
        makeRequest(),
        makeUser({ organizationId: undefined }),
      ),
    );
    expect(reads).toEqual([]);
  });
});
