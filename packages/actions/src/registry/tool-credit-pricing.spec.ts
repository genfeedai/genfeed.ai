import { CURATED_MEDIA_MODELS } from '@genfeedai/contracts/constants/curated-media-models.constant';
import { MODEL_KEYS } from '@genfeedai/contracts/constants/model-keys.constant';
import { BRAND_INTERVIEW_CREDIT_COST } from '@genfeedai/contracts/constants/tool-credit.constant';
import {
  estimateTurboRunCredits,
  TURBO_RUN_CAPTION_BASE_CREDITS,
} from '@genfeedai/contracts/constants/turbo-run-pricing.constant';
import type { ToolCreditPricing } from '@genfeedai/mcp-kit';
import {
  fixedCreditPricing,
  isSpendingCreditPricing,
} from '@genfeedai/mcp-kit';
import { describe, expect, it } from 'vitest';
import {
  MCP_CREDIT_PRICING_META_KEY,
  toMcpTool,
} from '../adapters/to-mcp-tool';
import {
  getMcpCatalogOperations,
  isMcpCatalogToolName,
} from './mcp-catalog-calls';
import { MEDIA_GENERATION_CREDIT_FLOORS } from './media-generation';
import {
  estimateToolCreditCost,
  requiresMcpApproval,
} from './tool-credit-pricing';
import { getToolByName, getToolsForSurface } from './tool-registry';

function pricingOf(name: string): ToolCreditPricing {
  const tool = getToolByName(name);
  if (!tool?.creditPricing) {
    throw new Error(`missing credit pricing for ${name}`);
  }
  return tool.creditPricing;
}

describe('tool credit pricing', () => {
  it('gates every credit-spending MCP action at the approval boundary', () => {
    // MCP lists merged tools; each action runs, and is gated as, its original tool.
    const spenders = getToolsForSurface('mcp')
      .flatMap((tool) =>
        isMcpCatalogToolName(tool.name)
          ? getMcpCatalogOperations(tool.name).map((operation) =>
              getToolByName(operation.executionName),
            )
          : [tool],
      )
      .filter((tool): tool is NonNullable<typeof tool> => tool !== undefined)
      .filter((tool) => {
        const pricing = tool.creditPricing;
        return (
          pricing !== undefined &&
          isSpendingCreditPricing(pricing, tool.creditCost)
        );
      });
    const ungated = spenders
      .filter((tool) => !requiresMcpApproval(tool))
      .map((tool) => tool.name)
      .sort();
    // Paid, but neither posting nor media generation: these run at once.
    expect(ungated).toEqual([
      'create_brand_from_url',
      'draft_brand_voice_profile',
      'enhance_prompt',
      'fetch_x_account_activity',
      'fetch_x_posts',
      'generate_content',
      'repurpose_post',
      'start_brand_interview',
      'translate_post',
    ]);
    expect(spenders.map((tool) => tool.name)).toContain('generate');
    expect(getToolByName('generate')?.mutationPolicy).toBe('direct');
    expect(requiresMcpApproval(getToolByName('generate'))).toBe(true);
  });

  it('requires MCP approval only for posting and media generation', () => {
    const pricing = fixedCreditPricing(0);
    expect(
      requiresMcpApproval({
        creditCost: 0,
        creditPricing: pricing,
        mutationPolicy: 'approval-required',
        name: 'create_scheduled_release',
      }),
    ).toBe(true);
    expect(
      requiresMcpApproval({
        creditCost: 0,
        creditPricing: pricing,
        mutationPolicy: 'approval-required',
        name: 'publish_article',
      }),
    ).toBe(true);
    expect(
      requiresMcpApproval({
        creditCost: 0,
        creditPricing: pricing,
        mutationPolicy: 'direct',
        name: 'generate',
      }),
    ).toBe(false);
    expect(requiresMcpApproval(undefined)).toBe(false);
  });

  it.each([
    'create_post',
    'create_article_draft',
    'create_brand_from_url',
    'enhance_prompt',
    'fetch_x_posts',
    'fetch_x_account_activity',
    'generate_content',
    'repurpose_post',
    'translate_post',
    'import_source_post',
    'import_research_ad',
    'start_brand_interview',
  ])('runs %s without an MCP approval', (name) => {
    expect(requiresMcpApproval(getToolByName(name))).toBe(false);
  });

  it.each([
    'generate',
    'transform_media',
    'generate_turbo_content',
    'run_clipper',
    'start_remix_generation',
    'replace_storyboard_character',
    'create_scheduled_release',
    'update_scheduled_release',
    'control_scheduled_release',
    'send_social_dm',
    'post_social_reply',
    'publish_article',
    'send_newsletter',
  ])('asks for an MCP approval on %s', (name) => {
    expect(requiresMcpApproval(getToolByName(name))).toBe(true);
  });

  it('does not mark a spending tool read-only', () => {
    const offenders = getToolsForSurface('mcp').filter((tool) => {
      const pricing = tool.creditPricing;
      return (
        tool.annotations?.readOnlyHint === true &&
        pricing !== undefined &&
        isSpendingCreditPricing(pricing, tool.creditCost)
      );
    });
    expect(offenders.map((tool) => tool.name)).toEqual([]);
  });

  it('describes generate and generate_turbo_content as variable ranges', () => {
    const floors = Object.values(MEDIA_GENERATION_CREDIT_FLOORS);
    const generate = getToolByName('generate');
    const turboRun = getToolByName('generate_turbo_content');
    expect(generate?.creditPricing).toEqual({
      maximum: Math.max(...floors),
      minimum: Math.min(...floors),
      mode: 'variable',
      unit: 'generation',
    });
    if (generate?.creditPricing?.mode === 'variable') {
      expect(generate.description).toContain(
        `Variable cost: ${generate.creditPricing.minimum}–${generate.creditPricing.maximum} credits per generation.`,
      );
    }
    expect(generate?.description).toContain(
      'resolved model-specific quote and confirmation',
    );
    expect(generate?.description).toContain(
      'an unresolved quote never means free generation',
    );
    expect(turboRun?.creditPricing?.mode).toBe('variable');
    if (turboRun?.creditPricing?.mode === 'variable') {
      expect(turboRun.creditPricing.unit).toBe('Turbo run');
      expect(turboRun.creditPricing.minimum).toBeGreaterThan(0);
      expect(turboRun.creditPricing.maximum).toBeGreaterThan(
        turboRun.creditPricing.minimum,
      );
      expect(turboRun.description).toContain(
        `Variable cost: ${turboRun.creditPricing.minimum}–${turboRun.creditPricing.maximum} credits per Turbo run.`,
      );
    }
    const listed = generate ? toMcpTool(generate) : undefined;
    expect(listed?._meta[MCP_CREDIT_PRICING_META_KEY]).toMatchObject({
      mode: 'variable',
      unit: 'generation',
    });
  });

  it('keeps Enhance and X paid but unconfirmed while options stay free', () => {
    for (const name of ['enhance_prompt', 'fetch_x_posts']) {
      const tool = getToolByName(name);
      expect(tool?.creditCost).toBe(1);
      expect(requiresMcpApproval(tool)).toBe(false);
      expect(tool?.description).toContain('Costs 1 credit');
    }
    const options = getToolByName('get_generation_options');
    expect(options?.creditCost).toBe(0);
    expect(requiresMcpApproval(options)).toBe(false);
  });

  it('estimates from the same helpers the debit path uses', () => {
    const generate = pricingOf('generate');
    expect(
      estimateToolCreditCost('generate', { type: 'image' }, generate),
    ).toBe(MEDIA_GENERATION_CREDIT_FLOORS.image);
    expect(
      estimateToolCreditCost(
        'generate_turbo_content',
        { count: 4 },
        pricingOf('generate_turbo_content'),
      ),
    ).toBe(estimateTurboRunCredits({ count: 4 }, { includeMedia: false }));
    expect(
      estimateToolCreditCost(
        'repurpose_post',
        { mode: 'agent' },
        pricingOf('repurpose_post'),
      ),
    ).toBe(TURBO_RUN_CAPTION_BASE_CREDITS);
    expect(
      estimateToolCreditCost(
        'repurpose_post',
        { mode: 'deterministic' },
        pricingOf('repurpose_post'),
      ),
    ).toBe(0);
    expect(
      estimateToolCreditCost(
        'transform_media',
        { operation: 'merge' },
        pricingOf('transform_media'),
      ),
    ).toBe(0);
    expect(
      estimateToolCreditCost(
        'transform_media',
        { operation: 'digital_twin', videoId: 'video-1' },
        pricingOf('transform_media'),
      ),
    ).toBe(0);
    expect(
      estimateToolCreditCost(
        'transform_media',
        { operation: 'digital_twin_consent', twinId: 'twin-1' },
        pricingOf('transform_media'),
      ),
    ).toBe(0);
    expect(
      estimateToolCreditCost(
        'transform_media',
        { operation: 'upscale_quote', videoId: 'video-1' },
        pricingOf('transform_media'),
      ),
    ).toBe(0);
    // A video upscale bills per second of the stored source: only the quote
    // operation can name the amount, so the estimate stays open.
    expect(
      estimateToolCreditCost(
        'transform_media',
        { operation: 'upscale', videoId: 'video-1' },
        pricingOf('transform_media'),
      ),
    ).toBeNull();
    expect(
      estimateToolCreditCost(
        'transform_media',
        { imageUrl: 'https://x.test/a.png', operation: 'upscale' },
        pricingOf('transform_media'),
      ),
    ).toBe(MEDIA_GENERATION_CREDIT_FLOORS.image);
    expect(
      estimateToolCreditCost(
        'transform_media',
        { operation: 'edit' },
        pricingOf('transform_media'),
      ),
    ).toBe(MEDIA_GENERATION_CREDIT_FLOORS.image);
    expect(
      estimateToolCreditCost(
        'transform_media',
        {},
        pricingOf('transform_media'),
      ),
    ).toBeNull();
  });

  it('prices quotes, the interview, and clip gates from their billing constants', () => {
    expect(pricingOf('generate_visual_code')).toEqual({
      mode: 'quote',
      quoteTool: 'quote_visual_code_generation',
    });
    expect(pricingOf('start_remix_generation')).toEqual({
      mode: 'quote',
      quoteTool: 'quote_remix_generation',
    });
    expect(
      estimateToolCreditCost(
        'generate_visual_code',
        { maximumCredits: 12 },
        pricingOf('generate_visual_code'),
      ),
    ).toBe(12);
    expect(
      estimateToolCreditCost(
        'start_remix_generation',
        { runId: 'run-1' },
        pricingOf('start_remix_generation'),
      ),
    ).toBeNull();
    expect(getToolByName('start_brand_interview')).toMatchObject({
      creditCost: 0,
      creditPricing: {
        amount: BRAND_INTERVIEW_CREDIT_COST,
        mode: 'fixed',
      },
    });
    const analysis = pricingOf('analyze_clipper_project');
    expect(analysis).toEqual({ amount: 0, mode: 'fixed' });
    expect(
      isSpendingCreditPricing(
        analysis,
        getToolByName('analyze_clipper_project')?.creditCost ?? 0,
      ),
    ).toBe(false);
    // A HeyGen avatar clip is held per second; raw-cut holds nothing.
    const avatarV = CURATED_MEDIA_MODELS.find(
      (model) => model.key === MODEL_KEYS.HEYGEN_AVATAR_V,
    );
    for (const name of ['run_clipper', 'create_clipper_project_from_youtube']) {
      expect(pricingOf(name)).toEqual({
        maximum: avatarV && 'costPerUnit' in avatarV ? avatarV.costPerUnit : -1,
        minimum: 0,
        mode: 'variable',
        unit: 'second of HeyGen avatar clip',
      });
      expect(isSpendingCreditPricing(pricingOf(name), 0)).toBe(true);
      expect(
        estimateToolCreditCost(name, { maxClips: 8 }, pricingOf(name)),
      ).toBeNull();
    }
  });
});

it('reserves the approved transform ceiling in estimates and never prices polling', () => {
  const estimate = (args: Record<string, unknown>) =>
    estimateToolCreditCost(
      'transform_media',
      args,
      pricingOf('transform_media'),
    );
  expect(estimate({ operation: 'segment_video', maximumCredits: 42 })).toBe(42);
  expect(estimate({ operation: 'segment_image', maximumCredits: 0 })).toBe(0);
  expect(estimate({ operation: 'video_sfx' })).toBe(0);
  expect(estimate({ operation: 'transform_status' })).toBe(0);
});
