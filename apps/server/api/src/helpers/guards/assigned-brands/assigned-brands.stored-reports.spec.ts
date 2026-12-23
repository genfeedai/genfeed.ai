/**
 * The write routes that reach stored organization-wide results hold a member to
 * their assigned brands (#14151). Each case runs the real guard against the
 * real handler's metadata, for a member with no brand assigned.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AgentStrategiesController } from '@api/collections/agent-strategies/controllers/agent-strategies.controller';
import { InsightsController } from '@api/collections/insights/controllers/insights.controller';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { MemberRole } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const prisma = asPrismaService({
  member: {
    findFirst: vi.fn().mockResolvedValue({
      brands: [],
      role: { key: MemberRole.USER },
    }),
  },
});

const guard = new AssignedBrandsGuard(
  new Reflector(),
  new BrandAccessService(prisma),
  prisma,
);

const ROUTES: ReadonlyArray<[Type, string]> = [
  [AgentStrategiesController, 'reportNow'],
  [InsightsController, 'getForecast'],
  [InsightsController, 'updateInsight'],
];

describe('stored report routes', () => {
  it.each(
    ROUTES.map(
      ([controller, method]) => [controller.name, method, controller] as const,
    ),
  )(
    '%s.%s refuses a member with no brand',
    async (_name, method, controller) => {
      const handler = controller.prototype[method];
      expect(handler).toBeTypeOf('function');

      const context = new ExecutionContextHost(
        [
          { params: {}, user: { organizationId: 'org-1', userId: 'user-1' } },
          {},
        ],
        controller,
        handler,
      );

      await expect(guard.canActivate(context)).rejects.toThrow(
        'No brand is assigned to you',
      );
    },
  );
});
