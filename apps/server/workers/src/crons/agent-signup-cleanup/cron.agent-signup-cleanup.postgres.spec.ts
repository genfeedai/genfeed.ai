import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { CronAgentSignupCleanupService } from '@workers/crons/agent-signup-cleanup/cron.agent-signup-cleanup.service';
import { createFixtureTables } from '@workers/testing/schema-fixture-tables';
import { Pool } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: a disposable loopback database, never production.
const connection = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;

/**
 * The sweep of unpaid agent workspaces against real PostgreSQL rows: what is
 * deleted, what stays, and that a payment always wins (#6760).
 */
describe.skipIf(!connection)(
  'unpaid agent workspace cleanup (PostgreSQL)',
  () => {
    const schema = `agent_cleanup_${randomUUID().replaceAll('-', '')}`;
    const now = new Date('2026-12-20T12:00:00.000Z');
    const expired = new Date('2026-12-20T11:00:00.000Z');
    const later = new Date('2026-12-20T13:00:00.000Z');
    let pool: Pool;
    let prisma: PrismaClient;
    let service: CronAgentSignupCleanupService;
    /** Stripe's side: the state of each checkout session. */
    const checkouts = new Map<string, 'complete' | 'expired' | 'open'>();
    let beforeExpire: () => Promise<void>;

    beforeAll(async () => {
      if (
        !connection ||
        !['localhost', '127.0.0.1', '[::1]'].includes(
          new URL(connection).hostname,
        )
      ) {
        throw new Error('Dedicated loopback PostgreSQL fixture is mandatory');
      }
      pool = new Pool({ connectionString: connection, max: 2 });
      const setup = await pool.connect();
      try {
        await setup.query(`CREATE SCHEMA "${schema}"`);
        await setup.query(`SET search_path TO "${schema}"`);
        await createFixtureTables(
          { query: setup.query.bind(setup) },
          new Set([
            'AgentSignup',
            'ApiKey',
            'Brand',
            'Member',
            'Organization',
            'Post',
            'PostGroup',
            'User',
          ]),
        );
      } finally {
        setup.release();
      }
      const url = new URL(connection);
      url.searchParams.set('options', `-c search_path=${schema}`);
      prisma = new PrismaClient({
        adapter: new PrismaPg(
          { connectionString: url.toString(), max: 2 },
          { schema },
        ),
      });
      const logger = {
        debug: vi.fn(),
        error: vi.fn(),
        log: vi.fn(),
        warn: vi.fn(),
      };
      const sessions = {
        expire: async (id: string) => {
          if (checkouts.get(id) !== 'open') {
            throw new Error('Only open sessions can be expired');
          }
          await beforeExpire();
          checkouts.set(id, 'expired');
        },
        retrieve: async (id: string) => {
          const status = checkouts.get(id);
          if (!status) throw new Error('No such checkout session');
          return { payment_status: 'unpaid', status };
        },
      };
      service = new CronAgentSignupCleanupService(
        logger as never,
        prisma as never,
        { stripe: { checkout: { sessions } } } as never,
      );
    });

    beforeEach(async () => {
      checkouts.clear();
      beforeExpire = async () => undefined;
      await prisma.agentSignup.deleteMany();
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool?.end();
    });

    async function seedWorkspace(
      fields: {
        checkout?: 'complete' | 'expired' | 'open' | 'unknown';
        expiresAt?: Date;
        hasOrganization?: boolean;
        isSignup?: boolean;
        paidAt?: Date;
      } = {},
    ): Promise<string> {
      const key = randomUUID();
      await prisma.user.create({
        data: { handle: `user-${key}`, id: `user-${key}` },
      });
      if (fields.hasOrganization !== false) {
        const owner = { organizationId: `org-${key}`, userId: `user-${key}` };
        await prisma.organization.create({
          data: {
            id: owner.organizationId,
            label: 'Agent workspace',
            slug: `org-${key}`,
            userId: owner.userId,
          },
        });
        await prisma.brand.create({
          data: {
            ...owner,
            id: `brand-${key}`,
            label: 'Brand',
            slug: `brand-${key}`,
          },
        });
        await prisma.member.create({
          data: {
            ...owner,
            currentBrandId: `brand-${key}`,
            id: `member-${key}`,
            roleId: 'role',
          },
        });
        await prisma.apiKey.create({
          data: {
            ...owner,
            id: `key-${key}`,
            key: `hash-${key}`,
            label: 'Agent',
          },
        });
        await prisma.postGroup.create({
          data: {
            baseContent: 'Draft',
            brandId: `brand-${key}`,
            id: `group-${key}`,
            organizationId: owner.organizationId,
            ownerId: owner.userId,
            title: 'Drafts',
          },
        });
        await prisma.post.create({
          data: {
            ...owner,
            brandId: `brand-${key}`,
            description: 'Draft',
            id: `post-${key}`,
          },
        });
      }
      if (fields.isSignup !== false) {
        const checkoutSessionId = fields.checkout ? `cs-${key}` : null;
        if (
          checkoutSessionId &&
          fields.checkout &&
          fields.checkout !== 'unknown'
        ) {
          checkouts.set(checkoutSessionId, fields.checkout);
        }
        await prisma.agentSignup.create({
          data: {
            checkoutSessionId,
            claimTokenHash: `claim-${key}`,
            expiresAt: fields.expiresAt ?? expired,
            id: `signup-${key}`,
            ipHash: 'ip',
            paidAt: fields.paidAt ?? null,
            userId: `user-${key}`,
          },
        });
      }
      return key;
    }

    /** What is still usable of a workspace; every name must go or stay together. */
    async function whatIsLeft(key: string): Promise<string[]> {
      const id = (name: string) => ({ id: `${name}-${key}`, isDeleted: false });
      const rows = {
        brand: await prisma.brand.findFirst({ where: id('brand') }),
        group: await prisma.postGroup.findFirst({ where: id('group') }),
        key: await prisma.apiKey.findFirst({
          where: { id: `key-${key}`, isRevoked: false },
        }),
        member: await prisma.member.findFirst({
          where: { ...id('member'), isActive: true },
        }),
        organization: await prisma.organization.findFirst({ where: id('org') }),
        post: await prisma.post.findFirst({ where: id('post') }),
        signup: await prisma.agentSignup.findFirst({
          where: { id: `signup-${key}` },
        }),
        user: await prisma.user.findFirst({ where: id('user') }),
      };
      return Object.entries(rows)
        .filter(([, row]) => row !== null)
        .map(([name]) => name);
    }

    const WORKSPACE = [
      'brand',
      'group',
      'key',
      'member',
      'organization',
      'post',
      'signup',
      'user',
    ];

    it('deletes an expired unpaid workspace and frees its names', async () => {
      const unpaid = await seedWorkspace();
      const customer = await seedWorkspace({ isSignup: false });

      expect(await service.deleteUnpaidWorkspaces(now)).toEqual({
        awaitingPayment: 0,
        deleted: 1,
        failed: 0,
      });

      expect(await whatIsLeft(unpaid)).toEqual([]);
      expect(
        await prisma.organization.findFirst({
          where: { slug: `org-${unpaid}` },
        }),
      ).toBeNull();
      expect(
        await prisma.brand.findFirst({ where: { slug: `brand-${unpaid}` } }),
      ).toBeNull();
      expect(await whatIsLeft(customer)).toEqual(
        WORKSPACE.filter((name) => name !== 'signup'),
      );
    });

    it('keeps paid workspaces and those with time left', async () => {
      const paid = await seedWorkspace({ paidAt: expired });
      const fresh = await seedWorkspace({ checkout: 'open', expiresAt: later });

      expect((await service.deleteUnpaidWorkspaces(now)).deleted).toBe(0);

      expect(await whatIsLeft(paid)).toEqual(WORKSPACE);
      expect(await whatIsLeft(fresh)).toEqual(WORKSPACE);
      expect(checkouts.get(`cs-${fresh}`)).toBe('open');
    });

    it('closes an open payment link before deleting', async () => {
      const key = await seedWorkspace({ checkout: 'open' });
      let leftWhileClosing: string[] = [];
      beforeExpire = async () => {
        leftWhileClosing = await whatIsLeft(key);
      };

      await service.deleteUnpaidWorkspaces(now);

      expect(leftWhileClosing).toEqual(WORKSPACE);
      expect(checkouts.get(`cs-${key}`)).toBe('expired');
      expect(await whatIsLeft(key)).toEqual([]);
    });

    it('keeps a workspace whose completed checkout is not recorded yet', async () => {
      const key = await seedWorkspace({ checkout: 'complete' });

      expect(await service.deleteUnpaidWorkspaces(now)).toEqual({
        awaitingPayment: 1,
        deleted: 0,
        failed: 0,
      });
      expect(await whatIsLeft(key)).toEqual(WORKSPACE);
    });

    it.each([
      ['a payment is recorded', { paidAt: now }],
      ['a new payment link is made', { checkoutSessionId: 'cs-new' }],
    ])('keeps the workspace when %s during the run', async (_name, data) => {
      const key = await seedWorkspace({ checkout: 'open' });
      beforeExpire = async () => {
        await prisma.agentSignup.update({
          data,
          where: { id: `signup-${key}` },
        });
      };

      expect((await service.deleteUnpaidWorkspaces(now)).deleted).toBe(0);
      expect(await whatIsLeft(key)).toEqual(WORKSPACE);
    });

    it('cleans up a registration whose setup stopped half way', async () => {
      const key = await seedWorkspace({ hasOrganization: false });

      expect((await service.deleteUnpaidWorkspaces(now)).deleted).toBe(1);
      expect(await whatIsLeft(key)).toEqual([]);
    });

    it('leaves one workspace alone when Stripe fails and deletes the rest', async () => {
      const broken = await seedWorkspace({
        checkout: 'unknown',
        expiresAt: new Date('2026-12-20T10:00:00.000Z'),
      });
      const unpaid = await seedWorkspace({ checkout: 'expired' });

      expect(await service.deleteUnpaidWorkspaces(now)).toEqual({
        awaitingPayment: 0,
        deleted: 1,
        failed: 1,
      });
      expect(await whatIsLeft(broken)).toEqual(WORKSPACE);
      expect(await whatIsLeft(unpaid)).toEqual([]);
    });
  },
);
