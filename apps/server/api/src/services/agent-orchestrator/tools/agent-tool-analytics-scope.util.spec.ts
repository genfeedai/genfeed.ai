import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { runWithinMemberBrands } from '@api/services/agent-orchestrator/tools/agent-tool-analytics-scope.util';
import type { CuratedActionName } from '@genfeedai/actions';
import { MemberRole } from '@genfeedai/contracts';
import {
  getBrandLimit,
  getFullBrandLimit,
  mayShareCache,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const runtime = vi.hoisted(() => ({ cloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const context = { organizationId: 'org-1', userId: 'user-1' };

function brandAccessFor(role: MemberRole, brandIds: string[]) {
  return new BrandAccessService(
    asPrismaService({
      member: {
        findFirst: async () => ({
          brands: brandIds.map((id) => ({ id })),
          role: { key: role },
        }),
      },
    }),
  );
}

/** What a tool's queries and shared cache reads are held to. */
async function seenBy(
  brandAccess: BrandAccessService,
  toolName: CuratedActionName,
) {
  const result = await runWithinMemberBrands(
    brandAccess,
    toolName,
    context,
    async () => {
      // A query issued after an await keeps the limit.
      await Promise.resolve();
      return {
        creditsUsed: 0,
        data: { limit: getBrandLimit(), sharesCache: mayShareCache() },
        success: true,
      };
    },
  );
  return result.data;
}

describe('runWithinMemberBrands', () => {
  beforeEach(() => {
    runtime.cloud = true;
  });

  it.each<CuratedActionName>([
    'analyze_performance',
    'check_goal_progress',
    'get_ads_research',
    'get_analytics',
    'get_outlier_posts',
    'get_stalled_items',
    'get_top_ingredients',
    'get_what_worked',
  ])('holds a member using %s to their assigned brands', async (toolName) => {
    await expect(
      seenBy(brandAccessFor(MemberRole.CREATOR, ['brand-a']), toolName),
    ).resolves.toEqual({ limit: ['brand-a'], sharesCache: false });
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'leaves a %s with every brand',
    async (role) => {
      await expect(
        seenBy(brandAccessFor(role, []), 'get_analytics'),
      ).resolves.toEqual({ limit: undefined, sharesCache: true });
    },
  );

  it('refuses a hosted member with no assigned brand', async () => {
    await expect(
      seenBy(brandAccessFor(MemberRole.CREATOR, []), 'get_analytics'),
    ).rejects.toThrow('No brand is assigned to you');
  });

  it('leaves self-hosted members unlimited', async () => {
    runtime.cloud = false;

    await expect(
      seenBy(brandAccessFor(MemberRole.CREATOR, []), 'get_analytics'),
    ).resolves.toEqual({ limit: undefined, sharesCache: true });
  });

  it.each<CuratedActionName>([
    'get_approval_summary',
    'get_assets',
    'get_clipper_projects',
    'get_editor_project',
    'get_editor_projects',
    'get_review_queue',
    'get_workflow_inputs',
    'get_workflow_runs',
    'inspect_workflow',
  ])('holds a member using %s to their assigned brands', async (toolName) => {
    await expect(
      seenBy(brandAccessFor(MemberRole.CREATOR, ['brand-a']), toolName),
    ).resolves.toEqual({ limit: ['brand-a'], sharesCache: false });
  });

  it.each<CuratedActionName>([
    'generate_media',
    'get_assets',
    'get_editor_projects',
    'get_review_queue',
  ])(
    'tells a member with no assigned brand whom to ask on %s',
    async (toolName) => {
      await expect(
        seenBy(brandAccessFor(MemberRole.CREATOR, []), toolName),
      ).rejects.toThrow(
        'No brand is assigned to you. Ask an owner or admin for access.',
      );
    },
  );

  it.each<CuratedActionName>([
    'get_account',
    'get_brands',
    'get_genfeed_tools',
    'request_input',
    'update_task_list',
  ])('still runs %s without a brand, held to none', async (toolName) => {
    await expect(
      seenBy(brandAccessFor(MemberRole.CREATOR, []), toolName),
    ).resolves.toEqual({ limit: [], sharesCache: false });
  });

  it('is refused when the request and the member share no brand', async () => {
    const seenByKey = (toolName: CuratedActionName) =>
      runWithBrandLimit(['brand-b'], () =>
        seenBy(brandAccessFor(MemberRole.CREATOR, ['brand-a']), toolName),
      );

    for (const toolName of ['get_review_queue', 'get_analytics'] as const) {
      await expect(seenByKey(toolName)).rejects.toThrow(
        'No brand is assigned to you',
      );
    }
  });

  it.each<CuratedActionName>([
    'check_onboarding_status',
    'create_brand',
    'create_brand_from_url',
    'get_brand_scan_status',
  ])('lets %s see every brand, before the first one too', async (toolName) => {
    for (const brandIds of [['brand-a'], []]) {
      await expect(
        seenBy(brandAccessFor(MemberRole.CREATOR, brandIds), toolName),
      ).resolves.toEqual({ limit: undefined, sharesCache: true });
    }
  });

  it('never widens a limit the request already carries', async () => {
    await expect(
      runWithBrandLimit(['brand-b'], () =>
        seenBy(
          brandAccessFor(MemberRole.CREATOR, ['brand-a', 'brand-b']),
          'get_analytics',
        ),
      ),
    ).resolves.toMatchObject({ limit: ['brand-b'] });
  });

  it('adds shared characters, not inside a run saved without them', async () => {
    const sharedWith = async () => {
      let organizationId: string | undefined;
      await runWithinMemberBrands(
        brandAccessFor(MemberRole.CREATOR, ['brand-a']),
        'get_assets',
        context,
        async () => {
          organizationId = getFullBrandLimit()?.sharedCharactersIn;
          return { creditsUsed: 0, success: true };
        },
      );
      return organizationId;
    };

    await expect(sharedWith()).resolves.toBe('org-1');
    await expect(
      runWithBrandLimit(['brand-a'], sharedWith),
    ).resolves.toBeUndefined();
    await expect(
      runWithBrandLimit(['brand-a'], sharedWith, 'org-1'),
    ).resolves.toBe('org-1');
  });
});
