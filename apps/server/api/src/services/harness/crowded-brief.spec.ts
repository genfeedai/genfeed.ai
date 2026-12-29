import { PostingCadenceCopyService } from '@api/collections/posting-cadences/services/posting-cadence-copy.service';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostThreadGenerationService } from '@api/collections/posts/services/post-thread-generation.service';
import { TurboIdeasBriefService } from '@api/collections/turbo-projects/services/turbo-ideas-brief.service';
import {
  BRAND_RULE,
  crowdedBriefHarness,
  SAVED_NOTE,
} from '@api/services/harness/crowded-brief.fixture';
import type { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { ScriptGenerationService } from '@api/services/script-generation/script-generation.service';
import { SkillBrandBriefService } from '@api/services/skill-executor/skill-brand-brief.service';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { TwitterPipelineService } from '@api/services/twitter-pipeline/twitter-pipeline.service';
import { PostCategory } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@api/collections/templates/services/templates.service', () => ({
  TemplatesService: class {},
}));

const BRAND = 'brand-1';
const ORG = 'org-1';
const USER = 'user-1';
const logger = createMockLogger();

/** What each feature hands to the model, or to the workflow that writes. */
type Feature = (harness: HarnessGenerationService) => Promise<unknown>;

const FEATURES: Record<string, Feature> = {
  'calendar post copy': async (harness) => {
    let prompt: unknown;
    await new PostingCadenceCopyService(
      {
        brand: { findFirst: async () => ({ label: 'Crumb' }) },
        post: { findMany: async () => [] },
      } as never,
      {
        chatCompletion: async ({ messages }: { messages: unknown }) => {
          prompt = messages;
          return { choices: [{ message: { content: 'Copy' } }] };
        },
      } as never,
      {
        checkOrganizationCreditsAvailable: async () => true,
        releaseReservation: async () => undefined,
        reserveCredits: async () => ({ amount: 1, id: 'hold-1' }),
        settleReservation: async () => undefined,
      } as never,
      { findOne: async () => ({ cost: 0, pricingType: 'fixed' }) } as never,
      harness,
      logger,
    ).generateCampaignCopy(
      ORG,
      USER,
      {
        brandId: BRAND,
        format: PostCategory.TEXT,
        instant: '2026-12-29T09:00:00.000Z',
        timezone: 'UTC',
      } as never,
      { brief: 'Launch day', cadence: null } as never,
    );
    return prompt;
  },
  'content written by a skill': (harness) =>
    new SkillBrandBriefService(harness, logger).resolve(
      { brandId: BRAND, organizationId: ORG, userId: USER } as never,
      { contentType: 'post' },
    ),
  scripts: async (harness) => {
    let prompt: unknown;
    await new ScriptGenerationService(
      harness,
      {
        chatCompletion: async ({ messages }: { messages: unknown }) => {
          prompt = messages;
          return { choices: [{ message: { content: 'Script' } }] };
        },
      } as never,
      logger,
      testTextTaskModel(),
    ).generate({
      brandId: BRAND,
      durationSeconds: 30,
      organizationId: ORG,
      platform: 'tiktok',
      topic: 'Launch day',
      userId: USER,
    });
    return prompt;
  },
  threads: async (harness) => {
    let asked: unknown;
    await new PostThreadGenerationService(
      {} as never,
      harness,
      logger,
      {} as never,
      {
        buildPrompt: async (_model: string, input: unknown) => ({ input }),
      } as never,
      {
        generateTextCompletionSync: async (_model: string, input: unknown) => {
          asked = input;
          return JSON.stringify(['Reply']);
        },
      } as never,
      { getRenderedPrompt: async () => 'Add a reply' } as never,
      {} as never,
    ).draftThread(
      { description: 'Tweet', id: 'post-1' } as PostDocument,
      { count: 2 },
      { brandId: BRAND, organizationId: ORG, userId: USER },
      { modelKey: 'openai/saved' },
    );
    return asked;
  },
  'turbo ideas': (harness) =>
    new TurboIdeasBriefService(harness, logger).resolve(
      BRAND,
      { angle: 'Launch day' } as never,
      { organizationId: ORG, userId: USER } as never,
    ),
  'X drafts': async (harness) => {
    let request: unknown;
    await new TwitterPipelineService(
      logger,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        runWorkflow: async ({ inputValues }: { inputValues: unknown }) => {
          request = inputValues;
          return { result: [] };
        },
      } as never,
      harness,
    ).draft(
      ORG,
      [],
      { description: 'Technical', handle: '@crumb', searchQuery: 'bread' },
      BRAND,
      { userId: USER } as never,
    );
    return request;
  },
};

describe('a brand whose rules and saved notes are over the limit', () => {
  it.each(Object.entries(FEATURES))(
    'writes %s against the rules and leaves the notes out',
    async (_name, write) => {
      const written = JSON.stringify(await write(crowdedBriefHarness()));

      expect(written).toContain(BRAND_RULE);
      expect(written).not.toContain(SAVED_NOTE);
    },
  );

  it.each(Object.entries(FEATURES))(
    'refuses %s when the rules alone are over it',
    async (_name, write) => {
      await expect(
        write(crowdedBriefHarness({ hasTooManyRules: true })),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    },
  );
});
