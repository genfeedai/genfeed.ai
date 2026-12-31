import { GENERATE_CONTENT_TEXT_CREDITS } from '@genfeedai/contracts/constants/tool-credit.constant';
import { WHAT_WORKED_AGENT_INSTRUCTION } from '@genfeedai/contracts/constants/what-worked.constant';
import { describe, expect, it } from 'vitest';
import {
  CURATED_ACTION_CATALOG,
  type CuratedActionCatalogEntry,
  getMcpCardKind,
  isActionOnSurface,
  isMcpCardedOperation,
  isPublishingApprovalRequired,
} from './curated-action-catalog';
import { MCP_CATALOG_TOOLS } from './mcp-catalog/catalog';
import { isMcpCatalogToolName, isMcpListedToolName } from './mcp-catalog-calls';
import { isReadOnlyToolName } from './mutation-policy';
import { SOURCE_TOOLS } from './source/index';
import { ALL_TOOLS, getToolByName, getToolsForSurface } from './tool-registry';
import { CORE_TOOLSET_NAME, isToolsetName } from './toolset-names';

describe('curated action catalog', () => {
  it('advertises only catalog kinds for the MCP preset filter', () => {
    expect(getToolByName('get_presets')?.parameters.properties?.kind).toEqual(
      expect.objectContaining({
        enum: [
          'image',
          'image-edit',
          'video',
          'ad',
          'playbook',
          'cinematic-short',
        ],
      }),
    );
  });

  it.each(['get_clip_context', 'edit_clip'])(
    'connects the installed clip-editor skill action %s to MCP',
    (name) => {
      expect(getToolByName(name)).toMatchObject({
        creditCost: 0,
        requiredRole: 'user',
        toolset: 'clipper',
        surfaces: { agent: true, mcp: true },
      });
    },
  );
  it('retains the tools a merged tool runs while listing only the merged tool', () => {
    const listed = getToolsForSurface('mcp').map((tool) => tool.name);
    for (const { name, operations } of MCP_CATALOG_TOOLS) {
      expect(listed, name).toContain(name);
      for (const { executes } of operations) {
        expect(getToolByName(executes)?.surfaces.mcp, executes).toBe(true);
        expect(listed, executes).not.toContain(executes);
      }
    }
  });
  it('exposes link imports on agent and MCP in the analytics toolset', () => {
    expect(getToolByName('track_post_link')).toMatchObject({
      creditCost: 0,
      requiredRole: 'user',
      toolset: 'analytics',
      mutationPolicy: 'direct',
      surfaces: { agent: true, mcp: true },
      parameters: { additionalProperties: false, required: ['brandId', 'url'] },
    });
  });
  it.each(['create_brand_from_url', 'get_brand_scan_status'])(
    'exposes %s on agent and MCP in the brand toolset',
    (name) => {
      expect(getToolByName(name)).toMatchObject({
        toolset: 'brand',
        requiredRole: name === 'create_brand_from_url' ? 'admin' : 'user',
        surfaces: { agent: true, mcp: true },
      });
    },
  );
  it('records reported publications as a free agent-only action without publishing approval', () => {
    const tool = getToolByName('record_external_publication');
    expect(tool).toMatchObject({
      creditCost: 0,
      requiredRole: 'user',
      toolset: 'content',
      mutationPolicy: 'direct',
      surfaces: { agent: true, mcp: false },
    });
    expect(tool?.parameters.additionalProperties).toBe(false);
    expect(tool?.parameters.properties).toHaveProperty('contextUrl');
    expect(tool?.parameters.properties.observedVisibility).toMatchObject({
      enum: ['public', 'private', 'unlisted', 'unknown'],
    });
    expect(tool?.parameters.properties.description).toMatchObject({
      maxLength: 1048576,
    });
    expect(tool?.parameters.properties).not.toHaveProperty('credentialId');
    expect(tool?.description).toContain('never publishes');
    const entry = CURATED_ACTION_CATALOG.find(
      (candidate) => candidate.name === 'record_external_publication',
    );
    expect(entry && isPublishingApprovalRequired(entry)).toBe(false);
  });
  it('is deterministically sorted with unique action names', () => {
    const names = CURATED_ACTION_CATALOG.map((entry) => entry.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(new Set(names).size).toBe(names.length);
  });

  it('declares a non-empty, duplicate-free surface set for every action', () => {
    for (const entry of CURATED_ACTION_CATALOG) {
      expect(entry.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(entry.surfaces.length).toBeGreaterThan(0);
      expect(new Set(entry.surfaces).size).toBe(entry.surfaces.length);
      expect(
        entry.surfaces.every(
          (surface) =>
            surface === 'agent' || surface === 'mcp' || surface === 'workflow',
        ),
      ).toBe(true);
    }
  });

  it('has exactly one definition for every reviewed action and no extras', () => {
    const catalogNames = CURATED_ACTION_CATALOG.map((entry) => entry.name);
    const definitionNames = SOURCE_TOOLS.map((tool) => tool.name).sort((a, b) =>
      a.localeCompare(b),
    );

    expect(definitionNames).toEqual(catalogNames);
    expect(new Set(definitionNames).size).toBe(definitionNames.length);
  });

  it('derives runtime surfaces exclusively from the catalog', () => {
    expect(ALL_TOOLS).toHaveLength(CURATED_ACTION_CATALOG.length);

    for (const entry of CURATED_ACTION_CATALOG) {
      const tool = getToolByName(entry.name);
      expect(tool, entry.name).toBeDefined();
      expect(tool?.surfaces).toEqual({
        agent: isActionOnSurface(entry, 'agent'),
        cliAgentVisible: isActionOnSurface(entry, 'agent'),
        mcp: isActionOnSurface(entry, 'mcp'),
      });
    }
  });

  it('lists exactly the cataloged actions on each runtime surface', () => {
    for (const surface of ['agent', 'mcp'] as const) {
      const expected = CURATED_ACTION_CATALOG.filter((entry) =>
        isActionOnSurface(entry, surface),
      )
        .filter((entry) => surface !== 'mcp' || isMcpListedToolName(entry.name))
        .map((entry) => entry.name);
      const actual = getToolsForSurface(surface).map((tool) => tool.name);
      expect(actual).toEqual(expected);
    }
  });

  it('contains no generated endpoint mirrors', () => {
    expect(ALL_TOOLS.some((tool) => tool.name.includes('__'))).toBe(false);
  });

  it('owns the exact reviewed set of publishing approval actions', () => {
    expect(
      CURATED_ACTION_CATALOG.filter(isPublishingApprovalRequired).map(
        (entry) => entry.name,
      ),
    ).toEqual([
      'approve_social_draft',
      'control_scheduled_release',
      'create_post',
      'create_scheduled_release',
      'manage_post_follow_up',
      'post_social_reply',
      'send_newsletter',
      'send_social_dm',
      'update_scheduled_release',
    ]);
  });

  it('reviews the agent-only ad remix and workflow input actions', () => {
    for (const name of [
      'generate_ad_pack',
      'get_workflow_inputs',
      'prepare_ad_launch_review',
    ]) {
      const tool = getToolByName(name);
      expect(tool, name).toBeDefined();
      expect(tool?.surfaces, name).toMatchObject({ agent: true, mcp: false });
      expect(tool?.description.length, name).toBeGreaterThan(0);
    }
  });

  it('keeps the ad remix schemas selectable and the launch draft review-only', () => {
    const adPack = getToolByName('generate_ad_pack');
    const launchReview = getToolByName('prepare_ad_launch_review');

    expect(adPack?.parameters.required).toEqual(['adId', 'source']);
    expect(launchReview?.parameters.required).toEqual(['adId', 'source']);
    expect(launchReview?.parameters.properties).toHaveProperty('dailyBudget');
    expect(launchReview?.description).toContain('never publishes live');
  });

  it('prices the brand voice draft and leaves the save free', () => {
    expect(getToolByName('draft_brand_voice_profile')?.creditCost).toBe(1);
    expect(getToolByName('save_brand_voice_profile')?.creditCost).toBe(0);
    expect(
      getToolByName('save_brand_voice_profile')?.parameters.required,
    ).toEqual(['voiceProfile']);
  });

  it('merges X post fetch and search into fetch_x_posts with no required argument', () => {
    const tool = getToolByName('fetch_x_posts');
    expect(tool?.parameters.required ?? []).toEqual([]);
    expect(Object.keys(tool?.parameters.properties ?? {}).sort()).toEqual([
      'brandId',
      'limit',
      'postIdOrUrl',
      'query',
      'sortOrder',
    ]);
    expect(getToolByName('fetch_x_post')).toBeUndefined();
    expect(getToolByName('search_x_posts')).toBeUndefined();
  });

  it('merges article get and search into MCP-only get_articles with no required argument', () => {
    const tool = getToolByName('get_articles');
    expect(tool?.surfaces).toMatchObject({ agent: false, mcp: true });
    expect(tool?.parameters.required ?? []).toEqual([]);
    expect(Object.keys(tool?.parameters.properties ?? {}).sort()).toEqual([
      'articleId',
      'brandId',
      'category',
      'limit',
      'query',
    ]);
    expect(getToolByName('get_article')).toBeUndefined();
    expect(getToolByName('search_articles')).toBeUndefined();
  });

  it('drops get_video_status because get_job_status covers videos', () => {
    expect(getToolByName('get_video_status')).toBeUndefined();
    expect(getToolByName('get_job_status')?.surfaces).toMatchObject({
      mcp: true,
    });
  });

  it('exposes the reviewed generation, edit, and analytics actions on both surfaces', () => {
    for (const name of [
      'analyze_performance',
      'generate',
      'get_analytics',
      'get_posts',
      'transform_media',
    ]) {
      expect(getToolByName(name)?.surfaces, name).toMatchObject({
        agent: true,
        mcp: true,
      });
    }
  });

  it('exposes headless-safe X read actions on both surfaces and keeps drafts agent-only', () => {
    for (const name of ['fetch_x_posts', 'fetch_x_account_activity']) {
      expect(getToolByName(name)?.surfaces, name).toMatchObject({
        agent: true,
        mcp: true,
      });
      expect(getToolByName(name)?.creditCost, name).toBe(1);
    }

    for (const name of ['draft_x_quote', 'draft_x_repost']) {
      expect(getToolByName(name)?.surfaces, name).toMatchObject({
        agent: true,
        mcp: false,
      });
    }
  });

  it('keeps the X thread and first-comment tools on the agent surface, behind approval for saves', () => {
    for (const name of [
      'draft_thread',
      'add_thread_posts',
      'add_first_comment',
    ]) {
      expect(getToolByName(name)?.surfaces, name).toMatchObject({
        agent: true,
        mcp: false,
      });
    }
    expect(getToolByName('draft_thread')?.mutationPolicy).toBe('direct');
    expect(getToolByName('add_thread_posts')?.mutationPolicy).toBe(
      'approval-required',
    );
    expect(getToolByName('add_first_comment')?.mutationPolicy).toBe(
      'approval-required',
    );
    expect(getToolByName('draft_thread')?.creditCost).toBe(
      GENERATE_CONTENT_TEXT_CREDITS,
    );
    expect(getToolByName('add_thread_posts')?.creditCost).toBe(0);
  });

  it('keeps in-product guided flows on the agent surface only', () => {
    // Deliberate boundaries.
    for (const name of [
      'create_brand',
      'get_outreach_sequence_analytics',
      'prepare_voice_clone',
      'rename_brand',
      'schedule_post',
    ]) {
      expect(getToolByName(name)?.surfaces, name).toMatchObject({
        agent: true,
        mcp: false,
      });
    }
  });

  it('describes brand identity mutations as confirmation-card actions', () => {
    for (const name of ['create_brand', 'rename_brand']) {
      const tool = getToolByName(name);
      expect(tool?.creditCost, name).toBe(0);
      expect(tool?.uiActionType, name).toBe('brand_identity_confirmation_card');
    }

    expect(getToolByName('rename_brand')?.parameters.required).toEqual([
      'label',
    ]);
  });

  it('keeps per-account ad performance reporting on the MCP surface only', () => {
    const adsReportingTools = ALL_TOOLS.filter(
      (tool) =>
        tool.name.startsWith('get_meta_') ||
        tool.name.startsWith('compare_meta_') ||
        tool.name.startsWith('get_google_ads_'),
    );

    expect(adsReportingTools).toHaveLength(14);
    for (const tool of adsReportingTools) {
      expect(tool.surfaces, tool.name).toMatchObject({
        agent: false,
        mcp: true,
      });
    }
  });

  it('exposes read-only scheduler capability discovery on MCP only', () => {
    for (const name of [
      'get_brand_publishing_readiness',
      'get_scheduler_capabilities',
      'validate_scheduler_target',
    ]) {
      const tool = getToolByName(name);
      const entry = CURATED_ACTION_CATALOG.find(
        (candidate) => candidate.name === name,
      );
      expect(tool, name).toBeDefined();
      expect(entry, name).toBeDefined();
      expect(tool?.surfaces, name).toMatchObject({ agent: false, mcp: true });
      expect(tool?.creditCost, name).toBe(0);
      expect(entry && isPublishingApprovalRequired(entry), name).toBe(false);
    }

    expect(
      getToolByName('get_brand_publishing_readiness')?.parameters.required,
    ).toEqual(['brandId']);
    expect(
      getToolByName('get_scheduler_capabilities')?.parameters.properties,
    ).toEqual(
      expect.objectContaining({
        includeHidden: expect.objectContaining({ type: 'boolean' }),
        includePlanned: expect.objectContaining({ type: 'boolean' }),
        platform: expect.objectContaining({ type: 'string' }),
      }),
    );
    expect(
      getToolByName('get_scheduler_capabilities')?.parameters.required ?? [],
    ).toEqual([]);
    expect(
      getToolByName('validate_scheduler_target')?.parameters.required,
    ).toEqual(['platform']);
    expect(
      Object.keys(
        getToolByName('validate_scheduler_target')?.parameters.properties ?? {},
      ).sort(),
    ).toEqual([
      'caption',
      'credentialId',
      'media',
      'platform',
      'publishMode',
      'scheduledDate',
      'settings',
      'visibility',
    ]);
  });

  it('publishes Instagram inspiration and review-only remix schemas on both surfaces', () => {
    const listTool = getToolByName('fetch_instagram_inspiration');
    const remixTool = getToolByName('create_instagram_remix_workflow');

    expect(listTool?.surfaces).toMatchObject({ agent: true, mcp: true });
    expect(listTool?.parameters.properties).toHaveProperty('brandId');
    expect(remixTool?.surfaces).toMatchObject({ agent: true, mcp: true });
    expect(remixTool?.parameters.required).toEqual(['username', 'shortcode']);
    expect(remixTool?.description).toContain('review-only');

    for (const name of [
      'get_ads_research',
      'get_ad_research_detail',
      'create_ad_remix_workflow',
    ]) {
      expect(getToolByName(name)?.surfaces).toMatchObject({
        agent: true,
        mcp: true,
      });
    }
  });

  it('assigns exactly one known toolset to every entry', () => {
    for (const entry of CURATED_ACTION_CATALOG) {
      expect(isToolsetName(entry.toolset), entry.name).toBe(true);
    }
  });

  it('places the always-on discovery meta tools in the core toolset, MCP-only', () => {
    for (const name of ['find_tools']) {
      const entry = CURATED_ACTION_CATALOG.find(
        (candidate) => candidate.name === name,
      );
      expect(entry, name).toBeDefined();
      expect(entry?.toolset, name).toBe(CORE_TOOLSET_NAME);
      expect(entry?.surfaces, name).toEqual(['mcp']);

      const tool = getToolByName(name);
      expect(tool?.creditCost, name).toBe(0);
      expect(tool?.requiredRole, name).toBe('user');
    }
  });

  it('groups representative actions into the expected toolsets', () => {
    const expected: ReadonlyArray<readonly [string, string]> = [
      ['get_account', 'core'],
      ['get_brands', 'core'],
      ['onboard_brand', 'core'],
      ['get_posts', 'content'],
      ['get_assets', 'core'],
      ['resolve_approval', 'core'],
      ['create_post', 'content'],
      ['repurpose_post', 'content'],
      ['translate_post', 'content'],
      ['generate_turbo_content', 'content'],
      ['generate', 'generation'],
      ['generate_visual_code', 'visual-code'],
      ['create_storyboard_remix', 'inspiration'],
      ['create_workflow', 'workflows'],
      ['create_ad_remix_workflow', 'workflows'],
      ['analyze_performance', 'analytics'],
      ['get_linkedin_connection_status', 'analytics'],
      ['get_social_conversations', 'social-inbox'],
      ['send_social_dm', 'social-inbox'],
      ['fetch_x_account_activity', 'social-inbox'],
      ['get_brand_completeness', 'brand'],
      ['get_brand_context', 'brand'],
      ['get_brand_publishing_readiness', 'scheduler'],
      ['start_brand_interview', 'brand'],
      ['get_meta_ad_accounts', 'ads'],
      ['get_ads_research', 'ads'],
      ['fetch_instagram_inspiration', 'inspiration'],
      ['get_tiktok_top_performers', 'inspiration'],
      ['analyze_clipper_project', 'clipper'],
      ['open_in_editor', 'editor'],
      ['search_knowledge', 'knowledge'],
      ['create_chat', 'agent-chat'],
      ['send_chat_message', 'agent-chat'],
      ['get_chat_reply', 'agent-chat'],
      ['verify_skills_pro_entitlement', 'skills-pro'],
      ['install_skills_pro_skill', 'skills-pro'],
      ['create_scheduled_release', 'scheduler'],
      ['validate_scheduler_target', 'scheduler'],
    ];

    for (const [name, toolset] of expected) {
      expect(getToolByName(name)?.toolset, name).toBe(toolset);
    }
  });
});

it('exposes explicit account recovery as a strict free agent-only direct action', () => {
  const tool = getToolByName('link_external_publication_credential');
  expect(tool).toMatchObject({
    creditCost: 0,
    requiredRole: 'user',
    toolset: 'content',
    mutationPolicy: 'direct',
    surfaces: { agent: true, mcp: false },
  });
  expect(tool?.parameters.additionalProperties).toBe(false);
  expect(tool?.parameters.required).toEqual([
    'brandId',
    'postId',
    'credentialId',
  ]);
  expect(Object.keys(tool?.parameters.properties ?? {}).sort()).toEqual([
    'brandId',
    'credentialId',
    'postId',
  ]);
  const entry = CURATED_ACTION_CATALOG.find(
    (candidate) => candidate.name === 'link_external_publication_credential',
  );
  expect(entry && isPublishingApprovalRequired(entry)).toBe(false);
});

describe('curated action catalog policy fields', () => {
  const surfaceNames = (entry: CuratedActionCatalogEntry): string[] => [
    ...entry.surfaces,
  ];

  it('declares a mutation policy for every write tool and none for a read', () => {
    // A merged tool takes its policy from the tools its actions run.
    const missing = CURATED_ACTION_CATALOG.filter(
      (entry) =>
        !isReadOnlyToolName(entry.name) &&
        !isMcpCatalogToolName(entry.name) &&
        !('mutationPolicy' in entry),
    ).map((entry) => entry.name);
    const onReads = CURATED_ACTION_CATALOG.filter(
      (entry) => isReadOnlyToolName(entry.name) && 'mutationPolicy' in entry,
    ).map((entry) => entry.name);

    expect(missing).toEqual([]);
    expect(onReads).toEqual([]);
  });

  it('classifies only write tools into a confirmation class or MCP approval scope', () => {
    const misplaced = CURATED_ACTION_CATALOG.filter(
      (entry: CuratedActionCatalogEntry) =>
        (entry.actionClass !== undefined ||
          entry.mcpApproval !== undefined ||
          entry.isMcpApprovalNeverSkipped === true ||
          entry.isMcpAgentConfirmed === true) &&
        !('mutationPolicy' in entry),
    ).map((entry) => entry.name);

    expect(misplaced).toEqual([]);
  });

  it('grants a Claude MCP tool only when it is listed on the MCP surface', () => {
    const unreachable = CURATED_ACTION_CATALOG.filter(
      (entry: CuratedActionCatalogEntry) =>
        (entry.claudeAccess === 'mcp' || entry.claudeAccess === 'both') &&
        !surfaceNames(entry).includes('mcp'),
    ).map((entry) => entry.name);

    expect(unreachable).toEqual([]);
  });

  it('puts MCP-only policy on tools that are on the MCP surface', () => {
    const unreachable = CURATED_ACTION_CATALOG.filter(
      (entry: CuratedActionCatalogEntry) =>
        (entry.mcpBrandRequired === true ||
          entry.mcpBrandRequiredWhenMultiple === true ||
          entry.mcpApproval !== undefined) &&
        !surfaceNames(entry).includes('mcp'),
    ).map((entry) => entry.name);

    expect(unreachable).toEqual([]);
  });

  it('names an existing tool as the quote tool and a card only for MCP tools', () => {
    const names = new Set<string>(
      CURATED_ACTION_CATALOG.map((entry) => entry.name),
    );
    const unknownQuote = CURATED_ACTION_CATALOG.filter(
      (entry: CuratedActionCatalogEntry) =>
        entry.quoteTool !== undefined && !names.has(entry.quoteTool),
    ).map((entry) => entry.name);
    const cardOffMcp = CURATED_ACTION_CATALOG.filter(
      (entry: CuratedActionCatalogEntry) =>
        entry.mcpCardKind !== undefined && !surfaceNames(entry).includes('mcp'),
    ).map((entry) => entry.name);

    expect(unknownQuote).toEqual([]);
    expect(cardOffMcp).toEqual([]);
  });

  it('gives every MCP tool the card of the in-app card it names', () => {
    const missing = CURATED_ACTION_CATALOG.flatMap(
      (entry: CuratedActionCatalogEntry) =>
        entry.uiActionType !== undefined &&
        surfaceNames(entry).includes('mcp') &&
        entry.mcpCardKind === undefined
          ? [`${entry.name} (${entry.uiActionType})`]
          : [],
    );

    expect(missing).toEqual([]);
  });

  it('reads quote pricing and card kind from the catalog entry', () => {
    expect(getToolByName('start_remix_generation')?.creditPricing).toEqual({
      mode: 'quote',
      quoteTool: 'quote_remix_generation',
    });
    expect(getMcpCardKind('get_posts')).toBe('post');
    expect(getMcpCardKind('create_scheduled_release')).toBe('summary');
    expect(getMcpCardKind('get_trends')).toBe('summary');
    expect(getMcpCardKind('get_news')).toBe('summary');
    expect(getMcpCardKind('get_posts')).toBe('post');
  });

  it('derives the published tool fields from the one catalog entry', () => {
    expect(getToolByName('create_scheduled_release')).toMatchObject({
      annotations: {
        destructiveHint: true,
        openWorldHint: true,
        readOnlyHint: false,
      },
      mutationPolicy: 'approval-required',
      surfaces: { agent: false, mcp: true },
      toolset: 'scheduler',
    });
    expect(getToolByName('get_account')).toMatchObject({
      uiActionType: 'credits_balance_card',
    });
    expect(getToolByName('fetch_x_posts')).toMatchObject({
      dataSource: 'provider-paid',
      mutationPolicy: 'direct',
    });
  });

  it('offers what worked as a read, an app card and an MCP card', () => {
    expect(getToolByName('get_what_worked')).toMatchObject({
      creditCost: 0,
      surfaces: { agent: true, mcp: true },
      toolset: 'insights',
      uiActionType: 'what_worked_card',
    });
    expect(getMcpCardKind('get_what_worked')).toBe('summary');
    expect(isReadOnlyToolName('get_what_worked')).toBe(true);
    const insights = MCP_CATALOG_TOOLS.find(
      (tool) => tool.name === 'get_insights',
    );
    expect(insights?.operations).toContainEqual({
      action: 'worked',
      executes: 'get_what_worked',
    });
  });

  it('keeps the instruction pointing at a read that exists', () => {
    expect(WHAT_WORKED_AGENT_INSTRUCTION).toContain(
      'get_insights(action=worked)',
    );
  });
});

describe('isMcpCardedOperation', () => {
  it('covers operations behind a tool that opens a card, and no others', () => {
    expect(getMcpCardKind('get_visual_code_catalog')).toBeUndefined();
    expect(isMcpCardedOperation('get_visual_code_catalog')).toBe(true);
    expect(isMcpCardedOperation('generate_image')).toBe(false);
  });
});
