import { AgentCampaignsController } from '@api/collections/agent-campaigns/controllers/agent-campaigns.controller';
import { AgentStrategiesController } from '@api/collections/agent-strategies/controllers/agent-strategies.controller';
import { BrandRemixGenerationController } from '@api/collections/content-runs/controllers/brand-remix-generation.controller';
import { ContentRunsController } from '@api/collections/content-runs/controllers/content-runs.controller';
import { VideosExtendController } from '@api/collections/videos/controllers/transformations/extend/videos-extend.controller';
import { AgentRunCancelController } from '@api/collections/workflow-executions/controllers/agent-run-cancel.controller';
import { WorkflowExecutionsController } from '@api/collections/workflow-executions/controllers/workflow-executions.controller';
import { WorkflowBatchController } from '@api/collections/workflows/controllers/workflow-batch.controller';
import { WorkflowExecutionController } from '@api/collections/workflows/controllers/workflow-execution.controller';
import { API_KEY_BRAND_LIMIT_REFUSED_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { RunCreditsInterceptor } from '@api/helpers/interceptors/run-credits/run-credits.interceptor';
import {
  omitLimitedRunCredits,
  omitRunCredits,
} from '@api/helpers/utils/response/omit-run-credits.util';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import {
  Controller,
  type ExecutionContext,
  Get,
  type INestApplication,
  UseInterceptors,
} from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

const run = {
  data: {
    attributes: {
      creditsUsed: 4,
      metadata: { costEstimate: { estimatedCredits: 4 }, label: 'daily' },
      nodeResults: [{ creditsUsed: 4, nodeId: 'n1' }],
      startedAt: new Date('2026-06-29T00:00:00.000Z'),
      status: 'completed',
    },
  },
};

const withoutCredits = {
  data: {
    attributes: {
      metadata: { label: 'daily' },
      nodeResults: [{ nodeId: 'n1' }],
      startedAt: '2026-06-29T00:00:00.000Z',
      status: 'completed',
    },
  },
};

/** Stands in for authentication: the caller the headers describe. */
class HeaderAuthGuard {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    req.user = {
      isApiKey: req.headers['x-caller'] !== 'member',
      ...(req.headers['x-caller'] === 'open-key'
        ? {}
        : { allowedBrandIds: ['brand-1'] }),
    };
    return true;
  }
}

@UseInterceptors(RunCreditsInterceptor)
@Controller('run')
class RunProbeController {
  @Get()
  read() {
    return run;
  }
}

describe('run credit fields', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [RunProbeController],
      providers: [{ provide: APP_GUARD, useClass: HeaderAuthGuard }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const read = (caller: string) =>
    request(app.getHttpServer()).get('/run').set('x-caller', caller);

  it('leaves them out for a brand-limited key', async () => {
    const response = await read('limited-key').expect(200);

    expect(response.body).toEqual(withoutCredits);
  });

  it.each(['open-key', 'member'])('keeps them for a %s', async (caller) => {
    const response = await read(caller).expect(200);

    expect(response.body.data.attributes.creditsUsed).toBe(4);
  });

  it('leaves them out of run data read under a brand limit only', () => {
    expect(omitLimitedRunCredits(run)).toBe(run);
    expect(
      runWithBrandLimit(['brand-1'], () => omitLimitedRunCredits(run)),
    ).toEqual(omitRunCredits(run));
  });

  it.each(['getCreditsEstimate', 'getCreditsEstimateForInputs'] as const)(
    'refuses a brand-limited key on %s',
    (handler) => {
      expect(
        Reflect.getMetadata(
          API_KEY_BRAND_LIMIT_REFUSED_KEY,
          WorkflowExecutionController.prototype[handler],
        ),
      ).toBe(true);
    },
  );

  it.each([
    AgentCampaignsController,
    AgentRunCancelController,
    AgentStrategiesController,
    BrandRemixGenerationController,
    ContentRunsController,
    VideosExtendController,
    WorkflowBatchController,
    WorkflowExecutionController,
    WorkflowExecutionsController,
  ])('covers %o', (controller) => {
    expect(
      Reflect.getMetadata(INTERCEPTORS_METADATA, controller) ?? [],
    ).toContain(RunCreditsInterceptor);
  });
});
