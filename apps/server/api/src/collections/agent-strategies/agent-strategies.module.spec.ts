import { AgentStrategiesModule } from '@api/collections/agent-strategies/agent-strategies.module';
import { AgentStrategyPerformanceModule } from '@api/collections/agent-strategies/agent-strategy-performance.module';
import { AgentStrategyAutopilotPerformanceService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-performance.service';
import { AgentStrategyAutopilotPlanningService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-planning.service';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { NewsRadarService } from '@api/collections/news-radar/services/news-radar.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('AgentStrategiesModule', () => {
  it.each([
    ['the news radar', NewsRadarService],
    ['organization module access', OrganizationModuleAccessService],
  ])('gives the planner %s', (_name, dependency) => {
    const needed: unknown[] = Reflect.getMetadata(
      'design:paramtypes',
      AgentStrategyAutopilotPlanningService,
    );
    const imports: Array<object | undefined> = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      AgentStrategiesModule,
    );
    // An import cycle would leave an undefined entry here.
    expect(imports).not.toContain(undefined);
    const exported = imports.flatMap((imported) =>
      typeof imported === 'function'
        ? (Reflect.getMetadata(MODULE_METADATA.EXPORTS, imported) ?? [])
        : [],
    );

    expect(needed).toContain(dependency);
    expect(exported).toContain(dependency);
  });

  it.each([
    ['planner', AgentStrategiesModule, AgentStrategyAutopilotPlanningService],
    [
      'performance reader',
      AgentStrategyPerformanceModule,
      AgentStrategyAutopilotPerformanceService,
    ],
  ])('gives the %s the ledger totals', (_name, module, reader) => {
    expect(Reflect.getMetadata('design:paramtypes', reader)).toContain(
      AgentStrategySpendService,
    );
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, module)).toContain(
      AgentStrategySpendService,
    );
  });
});
