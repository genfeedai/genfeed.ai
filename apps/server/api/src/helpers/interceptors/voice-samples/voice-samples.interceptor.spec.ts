import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { BrandsAgentConfigController } from '@api/collections/brands/controllers/brands-agent-config.controller';
import { VoiceSamplesInterceptor } from '@api/helpers/interceptors/voice-samples/voice-samples.interceptor';
import type { ActionOriginContext } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';

class Handlers {
  read(): void {}
}

const response = () => ({
  data: {
    attributes: {
      agentConfig: {
        voice: {
          exemplarTexts: ['quoted'],
          sampleOutput: 'quoted',
          tone: 'warm',
        },
      },
      createdAt: new Date(0),
      fields: [
        { key: 'voiceSampleOutput', proposedValue: 'quoted' },
        { key: 'voiceTone', proposedValue: 'warm' },
      ],
    },
    id: 'brand-1',
    type: 'brand',
  },
});

const withoutSamples = {
  data: {
    attributes: {
      agentConfig: { voice: { tone: 'warm' } },
      createdAt: new Date(0),
      fields: [{ key: 'voiceTone', proposedValue: 'warm' }],
    },
    id: 'brand-1',
    type: 'brand',
  },
};

describe('VoiceSamplesInterceptor', () => {
  const respond = (
    origin: ActionOriginContext,
    {
      handler = Handlers.prototype.read,
      body = response(),
      hasYoutube = true,
    }: { body?: unknown; handler?: unknown; hasYoutube?: boolean } = {},
  ) => {
    const none = { findFirst: async () => null };
    const interceptor = new VoiceSamplesInterceptor(
      asPrismaService({
        contentPerformance: none,
        credential: {
          findFirst: async ({ where }: { where: { OR: unknown[] } }) =>
            hasYoutube &&
            JSON.stringify(where.OR).includes('"brandId":"brand-1"')
              ? { id: 'channel' }
              : null,
        },
        post: none,
        sourcePost: none,
      }),
      new Reflector(),
    );
    const context = {
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => ({ user: { organizationId: 'org-1' } }),
      }),
    } as unknown as ExecutionContext;
    return runWithActionOrigin(origin, () =>
      lastValueFrom(interceptor.intercept(context, { handle: () => of(body) })),
    );
  };
  const [[, OUTSIDE]] = OUTSIDE_CALLERS;

  it.each(OUTSIDE_CALLERS)(
    'leaves saved voice samples out for %s and keeps the voice',
    async (_caller, origin) => {
      await expect(respond(origin)).resolves.toEqual(withoutSamples);
    },
  );

  it.each(IN_APP_CALLERS)('changes nothing for %s', async (_caller, origin) => {
    await expect(respond(origin)).resolves.toEqual(response());
  });

  it('decides for each brand of a list', async () => {
    const [{ data: first }, { data: second }] = [response(), response()];
    const other = { ...second, id: 'brand-2' };
    await expect(
      respond(OUTSIDE, { body: { data: [first, other] } }),
    ).resolves.toEqual({ data: [withoutSamples.data, other] });
  });

  it('keeps the samples of a brand without YouTube', async () => {
    await expect(respond(OUTSIDE, { hasYoutube: false })).resolves.toEqual(
      response(),
    );
  });

  it('returns a voice just drafted for the caller in full', async () => {
    await expect(
      respond(OUTSIDE, {
        handler: BrandsAgentConfigController.prototype.generateBrandVoice,
      }),
    ).resolves.toEqual(response());
  });
});
