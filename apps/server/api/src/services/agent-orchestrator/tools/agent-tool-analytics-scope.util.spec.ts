import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { runWithinAnalyticsBrands } from '@api/services/agent-orchestrator/tools/agent-tool-analytics-scope.util';
import type { CuratedActionName } from '@genfeedai/actions';
import { MemberRole } from '@genfeedai/contracts';
import {
  getBrandLimit,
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
  const result = await runWithinAnalyticsBrands(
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

describe('runWithinAnalyticsBrands', () => {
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

  it('leaves every other tool unchanged', async () => {
    await expect(
      seenBy(brandAccessFor(MemberRole.CREATOR, ['brand-a']), 'get_assets'),
    ).resolves.toEqual({ limit: undefined, sharesCache: true });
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
});
