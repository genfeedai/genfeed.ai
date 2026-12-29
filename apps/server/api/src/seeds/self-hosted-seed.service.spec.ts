import { SelfHostedSeedService } from '@api/seeds/self-hosted-seed.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  LOWEST_COST_AGENT_CHAT_MODEL_KEY,
  LOWEST_COST_IMAGE_MODEL_KEY,
  LOWEST_COST_VIDEO_MODEL_KEY,
} from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

const IMAGE = { defaultImageModel: LOWEST_COST_IMAGE_MODEL_KEY };
const VIDEO = { defaultVideoModel: LOWEST_COST_VIDEO_MODEL_KEY };
const CHAT = { defaultModel: LOWEST_COST_AGENT_CHAT_MODEL_KEY };
const TABLES = [
  'brand',
  'credential',
  'member',
  'organization',
  'organizationSetting',
  'role',
  'user',
  'workflow',
];

function createWorld() {
  const tables = createInMemoryTables({
    defaults: { organization: { isDefault: false } },
    unique: {
      credential: ['brandId', 'platform'],
      member: ['organizationId', 'userId'],
      organizationSetting: ['organizationId'],
      role: ['key'],
      user: ['email'],
    },
  });
  const service = new SelfHostedSeedService(
    asPrismaService(createInMemoryPrisma(tables) as object),
    createMockLogger(),
  );
  return {
    all: () =>
      structuredClone(
        Object.fromEntries(TABLES.map((name) => [name, tables.table(name)])),
      ),
    boot: () => service.onApplicationBootstrap(),
    insert: tables.insert,
    table: tables.table,
  };
}

/** The workspace of an installation from before members decided access. */
function createOldInstallation() {
  const world = createWorld();
  const organization = world.insert('organization', {
    id: 'org-1',
    isDefault: true,
    userId: 'owner',
  });
  const settings = world.insert('organizationSetting', {
    id: 'settings-1',
    organizationId: 'org-1',
  });
  const brand = (id: string, values: Row = {}) =>
    world.insert('brand', {
      createdAt: new Date('2026-02-01'),
      id,
      organizationId: 'org-1',
      ...values,
    });
  return { ...world, brand, organization, settings };
}

describe('SelfHostedSeedService', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('adds nothing to a hosted installation', async () => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
    const world = createWorld();

    await world.boot();

    expect(Object.values(world.all()).flat()).toEqual([]);
  });

  describe('the first start', () => {
    it('creates one workspace that is ready to use', async () => {
      const world = createWorld();

      await world.boot();

      const { brand, credential, member, organization, user, ...others } =
        world.all();
      expect(user).toMatchObject([
        { isDefault: true, isOnboardingCompleted: true },
      ]);
      expect(organization).toMatchObject([
        {
          isDefault: true,
          isSelected: true,
          onboardingCompleted: true,
          userId: user[0].id,
        },
      ]);
      expect(others.organizationSetting).toMatchObject([
        {
          ...CHAT,
          ...IMAGE,
          ...VIDEO,
          isFirstLogin: false,
          organizationId: organization[0].id,
        },
      ]);
      expect(brand).toMatchObject([
        {
          ...IMAGE,
          ...VIDEO,
          isDefault: true,
          organizationId: organization[0].id,
          userId: user[0].id,
        },
      ]);
      expect(credential).toMatchObject([
        {
          brandId: brand[0].id,
          externalHandle: brand[0].slug,
          isConnected: true,
          organizationId: organization[0].id,
          platform: 'GENFEED',
          userId: user[0].id,
        },
      ]);
      const owner = others.role.find(({ key }) => key === 'owner');
      expect(member).toMatchObject([
        {
          currentBrandId: brand[0].id,
          isActive: true,
          organizationId: organization[0].id,
          roleId: owner?.id,
          roleKey: 'owner',
          userId: user[0].id,
        },
      ]);
      // Signing up looks these roles up.
      expect(others.role.map(({ key }) => key)).toEqual([
        'owner',
        'admin',
        'user',
      ]);
      expect(others.workflow).toEqual([]);
    });

    it('changes nothing on the next start', async () => {
      const world = createWorld();
      await world.boot();
      const before = world.all();

      await world.boot();

      const later = world.all();
      expect({ ...later, role: [] }).toEqual({ ...before, role: [] });
      expect(later.role).toHaveLength(3);
    });
  });

  describe('an old installation', () => {
    it('makes the owner a member, on the oldest brand that is left', async () => {
      const world = createOldInstallation();
      world.brand('newer');
      world.brand('oldest', { createdAt: new Date('2026-01-02') });
      world.brand('deleted', {
        createdAt: new Date('2026-01-01'),
        isDeleted: true,
      });
      world.brand('foreign', {
        createdAt: new Date('2025-01-01'),
        organizationId: 'org-2',
      });

      await world.boot();

      expect(world.table('member')).toMatchObject([
        {
          currentBrandId: 'oldest',
          isActive: true,
          organizationId: 'org-1',
          roleKey: 'owner',
          userId: 'owner',
        },
      ]);
      expect(world.table('user')).toEqual([]);
      expect(world.table('organization')).toHaveLength(1);
    });

    it('starts without a brand, but adds no member then', async () => {
      const world = createOldInstallation();

      await world.boot();

      expect(world.table('member')).toEqual([]);
      expect(world.table('role')).toHaveLength(3);
    });

    it('lets a deactivated owner back in and keeps the rest of the row', async () => {
      const world = createOldInstallation();
      world.brand('brand-1');
      const values = {
        currentBrandId: 'brand-2',
        isActive: false,
        organizationId: 'org-1',
        roleKey: 'admin',
        userId: 'owner',
      };
      const others = [
        world.insert('member', { ...values, organizationId: 'org-2' }),
        world.insert('member', { ...values, userId: 'colleague' }),
      ];
      const owner = world.insert('member', values);

      await world.boot();

      expect(owner).toMatchObject({
        currentBrandId: 'brand-2',
        isActive: true,
        roleKey: 'admin',
      });
      expect(others.map(({ isActive }) => isActive)).toEqual([false, false]);
      expect(world.table('member')).toHaveLength(3);
    });

    it('brings back a deleted role instead of adding it twice', async () => {
      const world = createOldInstallation();
      const role = world.insert('role', {
        isDeleted: true,
        key: 'admin',
        label: 'Administrators',
      });

      await world.boot();

      expect(role).toMatchObject({ isDeleted: false, label: 'Administrators' });
      expect(world.table('role')).toHaveLength(3);
    });

    it('fills in only the default models nobody chose', async () => {
      const world = createOldInstallation();
      world.settings.defaultModel = 'chosen/chat';
      const empty = world.brand('empty');
      const half = world.brand('half', { defaultImageModel: 'chosen/image' });
      const chosen = world.brand('chosen', {
        defaultImageModel: 'chosen/image',
        defaultVideoModel: 'chosen/video',
      });
      const outside = [
        world.brand('deleted', { isDeleted: true }),
        world.brand('foreign', { organizationId: 'org-2' }),
        world.insert('organizationSetting', { organizationId: 'org-2' }),
      ];
      const before = structuredClone([chosen, ...outside]);

      await world.boot();

      expect(world.settings).toMatchObject({
        ...IMAGE,
        ...VIDEO,
        defaultModel: 'chosen/chat',
      });
      expect(empty).toMatchObject({ ...IMAGE, ...VIDEO });
      expect(half).toMatchObject({
        ...VIDEO,
        defaultImageModel: 'chosen/image',
      });
      expect([chosen, ...outside]).toEqual(before);

      Object.assign(world.settings, {
        defaultImageModel: 'chosen/image',
        defaultModel: null,
        defaultVideoModel: 'chosen/video',
      });
      await world.boot();
      expect(world.settings).toMatchObject({
        ...CHAT,
        defaultImageModel: 'chosen/image',
        defaultVideoModel: 'chosen/video',
      });
    });
  });
});
