/**
 * Creating or changing an affiliate code follows the member's brands; reading
 * your own codes does not. The controller, the guard and the brand-access
 * service are the real ones; the codes and the sign-in are stand-ins.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ReferralsController } from '@api/collections/referrals/controllers/referrals.controller';
import { ReferralsService } from '@api/collections/referrals/services/referrals.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MemberRole } from '@genfeedai/contracts';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  type CanActivate,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const OWN_BRAND = 'clh1111111111111111111111';
const OTHER_BRAND = 'clh3333333333333333333333';
const membership = { brandIds: [] as string[], role: MemberRole.CREATOR };

type CodeRow = { brandId: string | null; id: string; isActive: boolean };
let codes: CodeRow[] = [];

/** As the database client does, held to the brands of the request. */
const isInReach = (brandId: string | null) =>
  brandId === null || (getBrandLimit()?.includes(brandId) ?? true);

class SignedInGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    context.switchToHttp().getRequest().user = {
      brandId: OWN_BRAND,
      id: 'user-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    return true;
  }
}

describe('affiliate codes of a member limited to some brands', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const prisma = asPrismaService({
      brand: {
        findFirst: async ({
          where,
        }: {
          where: { id: { in: string[]; notIn: string[] } };
        }) =>
          [OWN_BRAND, OTHER_BRAND]
            .filter((id) => where.id.in.includes(id))
            .filter((id) => !where.id.notIn.includes(id))
            .map((id) => ({ id }))[0] ?? null,
      },
      credential: { findFirst: async () => null },
      ingredient: { findFirst: async () => null },
      post: { findFirst: async () => null },
      member: {
        findFirst: async () => ({
          brands: membership.brandIds.map((id) => ({ id })),
          role: { key: membership.role },
        }),
      },
    });
    const module = await Test.createTestingModule({
      controllers: [ReferralsController],
      providers: [
        BrandAccessService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: ReferralsService,
          useValue: {
            createCode: async (
              _actor: unknown,
              { brandId = null }: { brandId?: string | null },
            ) => {
              if (!isInReach(brandId))
                throw new NotFoundException('Affiliate code');
              const row = { brandId, id: 'new-code', isActive: true };
              codes.push(row);
              return row;
            },
            listMyRewards: async () => [],
            setCodeActive: async (
              _actor: unknown,
              codeId: string,
              isActive: boolean,
            ) => {
              const row = codes.find(({ id }) => id === codeId);
              if (!row || !isInReach(row.brandId)) {
                throw new NotFoundException('Affiliate code');
              }
              row.isActive = isActive;
              return { id: row.id, isActive };
            },
          },
        },
        { provide: APP_GUARD, useClass: SignedInGuard },
        { provide: APP_GUARD, useClass: AssignedBrandsGuard },
        { provide: APP_INTERCEPTOR, useClass: BrandLimitInterceptor },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    membership.role = MemberRole.CREATOR;
    membership.brandIds = [OWN_BRAND];
    codes = [
      { brandId: OWN_BRAND, id: 'own-code', isActive: true },
      { brandId: OTHER_BRAND, id: 'other-code', isActive: true },
    ];
  });

  const create = (body: object) =>
    request(app.getHttpServer()).post('/referrals/me/codes').send(body);
  const turnOff = (codeId: string) =>
    request(app.getHttpServer())
      .patch(`/referrals/me/codes/${codeId}`)
      .send({ isActive: false });

  it('creates and changes codes of their brands, or of no brand', async () => {
    await create({ brandId: OWN_BRAND }).expect(201);
    await create({ code: 'ada-invites' }).expect(201);
    await turnOff('own-code').expect(200);

    expect(codes).toHaveLength(4);
    expect(codes[0].isActive).toBe(false);
  });

  it('creates and changes no code of another brand', async () => {
    const created = await create({ brandId: OTHER_BRAND });
    const changed = await turnOff('other-code');

    expect(created.status).toBeGreaterThanOrEqual(403);
    expect(changed.status).toBeGreaterThanOrEqual(403);
    expect(codes).toHaveLength(2);
    expect(codes[1].isActive).toBe(true);
  });

  it('lets a member without a brand read their rewards, not add a code', async () => {
    membership.brandIds = [];

    await request(app.getHttpServer()).get('/referrals/me/rewards').expect(200);
    await create({ code: 'ada-invites' }).expect(403);
    expect(codes).toHaveLength(2);
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'leaves every brand to the %s role',
    async (role) => {
      membership.role = role;

      await create({ brandId: OTHER_BRAND }).expect(201);
      await turnOff('other-code').expect(200);
    },
  );
});
