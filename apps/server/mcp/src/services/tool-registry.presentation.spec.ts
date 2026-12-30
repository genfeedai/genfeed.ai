import {
  type CanonicalToolDefinition,
  getMcpCatalogOperations,
  getToolByName,
  getToolsForSurface,
} from '@genfeedai/actions';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { createEndpointRegistries } from '@mcp/services/tool-registry.endpoints.testing';
import type { McpAppResult } from '@mcp/shared/interfaces/mcp-app.interface';

const fixture = {
  id: 'result-private',
  organizationId: 'org-private',
  name: 'Example result',
  title: 'Example result',
  label: 'Example result',
  status: 'COMPLETED',
  content: 'Example content',
  url: 'https://example.com/result',
  expiresInSeconds: 60,
  conversations: [],
  messages: [],
  count: 0,
  profile: {
    role: 'user',
    userId: 'user-private',
    isOnboardingCompleted: true,
  },
  uploadUrl: 'https://storage.example.com/upload?secret=private',
};

function inputFor(schema: unknown, key = ''): unknown {
  if (!isRecord(schema)) return 'Example';
  if (Array.isArray(schema.enum)) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.anyOf)) return inputFor(schema.anyOf[0], key);
  if (schema.type === 'object' || isRecord(schema.properties)) {
    const properties = isRecord(schema.properties) ? schema.properties : {};
    return Object.fromEntries(
      (Array.isArray(schema.required) ? schema.required : [])
        .filter((name): name is string => typeof name === 'string')
        .map((name) => [name, inputFor(properties[name], name)]),
    );
  }
  if (schema.type === 'array') return [inputFor(schema.items, key)];
  if (schema.type === 'boolean') return true;
  if (schema.type === 'number' || schema.type === 'integer') return 1;
  if (/url/i.test(key)) return 'https://example.com/source';
  if (/clientRequestId/.test(key))
    return '00000000-0000-4000-8000-000000000001';
  if (/Id$|Ids$/.test(key)) return 'input-private';
  if (key === 'timezone') return 'UTC';
  if (key === 'slug') return 'example';
  return 'Example';
}

function build() {
  let approval: Record<string, unknown> = {};
  const pictures = {
    characterId: 'input-private',
    pictureAssetIds: ['result-private'],
  };
  const usage = {
    connectedAccountCount: 0,
    grantedOrganizationNames: [],
    hasVoice: false,
    isAutopilotEnabled: false,
    isUsedInOtherBrands: false,
    mediaCount: 1,
    pictureCount: 1,
    postCount: 1,
    scheduledPostCount: 0,
    trainingCount: 0,
  };
  const content = {
    addCharacterPictures: vi.fn().mockResolvedValue(pictures),
    reorderCharacterPictures: vi.fn().mockResolvedValue(pictures),
    removeCharacterPicture: vi.fn().mockResolvedValue(pictures),
    checkCharacter: vi
      .fn()
      .mockResolvedValue({ characterId: 'input-private', usage }),
    mergeCharacters: vi.fn().mockResolvedValue(pictures),
    deleteCharacter: vi.fn().mockResolvedValue({
      characterId: 'input-private',
    }),
    editPost: vi.fn().mockResolvedValue({
      description: 'Example content',
      draftUrl: null,
      editedOnPlatform: true,
      label: null,
      platform: 'linkedin',
      postId: 'input-private',
      publishedUrl: 'https://example.com/result',
    }),
    moveAssets: vi.fn().mockResolvedValue({
      moved: [
        {
          brandId: 'result-private',
          droppedTagIds: [],
          folderId: null,
          id: 'result-private',
          isCharacterCleared: false,
          organizationId: 'org-private',
        },
      ],
      refused: [],
      targetBrandId: 'result-private',
      targetOrganizationId: 'org-private',
    }),
  };
  const methods: Record<string, ReturnType<typeof vi.fn>> = {
    executeAgentTool: vi
      .fn()
      .mockResolvedValue({ success: true, creditsUsed: 0, data: fixture }),
    deleteAsset: vi
      .fn()
      .mockResolvedValue({ assetId: 'input-private', verified: true }),
    deletePost: vi.fn().mockResolvedValue({
      deletedOnPlatform: false,
      draftUrl: null,
      media: { deleted: [], kept: [] },
      platform: null,
      platformDeletion: 'not-requested',
      postId: 'input-private',
      previousStatus: 'draft',
      publishedUrl: null,
      verified: { mediaGone: true, postGone: true },
    }),
    listPresets: vi
      .fn()
      .mockResolvedValue([
        { category: 'image', key: 'studio-banner', label: 'Banner' },
      ]),
    listWorkflowTemplates: vi.fn().mockResolvedValue([
      {
        category: 'image',
        description: 'Example content',
        estimate: { credits: null, status: 'unavailable', unpricedNodeIds: [] },
        id: 'example-template',
        inputs: [],
        name: 'Example result',
        outputs: [],
        variations: 1,
      },
    ]),
    evaluateMcpToolResult: vi.fn().mockResolvedValue({ outcome: 'allowed' }),
    isApprovalRequired: vi.fn().mockResolvedValue(true),
    runConfirmed: vi.fn(async (work: () => Promise<unknown>) => work()),
    runYoutubeApproved: vi.fn(
      async (_approvalId: string, work: () => Promise<unknown>) => work(),
    ),
    createApproval: vi.fn(async (toolName, args) => {
      approval = {
        id: 'approval-private',
        status: 'PENDING',
        toolName,
        arguments: args,
      };
      return approval;
    }),
    resolveApproval: vi.fn(async () => ({ ...approval, status: 'APPROVED' })),
    // A reviewer approved it in the inbox; MCP only redeems it.
    getApproval: vi.fn(async () => ({ ...approval, status: 'APPROVED' })),
  };
  const workspaceApp = {
    createTask: async () => fixture,
    getReviewRun: async () => ({ id: fixture.id, attributes: { items: [] } }),
    getTask: async () => fixture,
    listActivity: async () => [fixture],
    listInbox: async () => [fixture],
    listTasks: async () => [fixture],
    updateTask: async () => fixture,
  };
  const client = new Proxy(methods, {
    get(target, key: string) {
      if (key === 'scheduler')
        return { listPostFollowUps: async () => [fixture] };
      if (key === 'workspaceApp') return workspaceApp;
      if (key === 'brandKit') return { updateSection: async () => undefined };
      if (key === 'content') return content;
      if (key === 'remix') return { importResearchAd: async () => fixture };
      if (key === 'ads')
        return {
          createMetaDraft: async () => fixture,
          discoverAds: async () => fixture,
          searchAds: async () => fixture,
          updateMetaEntity: async () => ({
            applied: { status: 'PAUSED' },
            id: 'input-private',
            record: fixture,
          }),
        };
      if (key === 'ownerSettings')
        return {
          deleteBrand: async () => undefined,
          disconnectChannel: async () => undefined,
          listContentAgents: async () => [],
          previewChannelDisconnect: async () => ({
            channel: { id: 'credential-private' },
            scheduledPosts: [],
            scheduledPostsTotal: 0,
          }),
          readPostingTimes: async () => [{ hour: 9, minute: 0 }],
          replacePostingTimes: async () => [{ hour: 9, minute: 0 }],
          readBrand: async () => ({ id: 'brand-private', label: 'Example' }),
          updateBrandSettings: async () => ({
            id: 'brand-private',
            label: 'Example',
          }),
          readOrganizationSettings: async () => ({
            organizationId: 'org-private',
            settings: { isWatermarkEnabled: true },
          }),
          updateOrganizationSettings: async () => ({
            organizationId: 'org-private',
            settings: { isWatermarkEnabled: true },
          }),
        };
      target[key] ??= vi
        .fn()
        .mockResolvedValue(
          /^(list|search|compare)|TopPerformers$/.test(key)
            ? key === 'listSocialConversations'
              ? fixture
              : [fixture]
            : fixture,
        );
      return target[key];
    },
  });
  const logger = createMockLogger();
  return createEndpointRegistries(
    client as unknown as ClientService,
    logger,
    'superadmin',
  );
}

/** Arguments that satisfy one tool's schema, plus what its behaviour needs. */
function argsFor(tool: CanonicalToolDefinition): Record<string, unknown> {
  const args = inputFor(tool.parameters) as Record<string, unknown>;
  if (tool.name === 'get_articles') args.query = 'AI';
  if (tool.name === 'update_article_draft') args.label = 'Example';
  if (tool.name === 'edit_published_post') args.description = 'Example';
  if (tool.name === 'save_character') args.handle = 'example';
  if (tool.name === 'update_remix_concept')
    args.edits = { output: { count: 2 } };
  if (tool.name === 'onboard_brand') args.action = 'complete';
  if (tool.name === 'update_ads_campaign') args.campaignId = '1234';
  if (tool.name === 'update_ads_adset') args.adSetId = '1234';
  if (tool.name === 'update_ads_ad') args.adId = '1234';
  if (tool.name === 'get_preset') args.key = 'studio-banner';
  if (tool.name === 'analyze_clipper_project') args.brandId = 'input-private';
  if (tool.name === 'execute_workflow') args.workflowId = 'ad-remix-review';
  if (tool.name === 'install_system_workflow')
    args.canonicalId = 'daily-trends-digest';
  if (tool.name === 'manage_task') args.action = 'complete';
  if (tool.name === 'manage_brand_kit')
    args.fields = { primaryColor: '#AABBCC' };
  if (tool.name === 'manage_organization_settings') args.action = 'read';
  if (tool.name === 'manage_content_agent') args.action = 'list';
  if (tool.name === 'manage_channel_settings') {
    args.action = 'posting_times';
    args.credentialId = 'credential-private';
  }
  if (tool.name === 'manage_brand_settings') {
    args.action = 'update';
    args.settings = { description: 'Example' };
  }
  if (tool.name === 'run_clipper') args.mode = 'raw-cut';
  // One release or a batch is required, neither field alone.
  if (tool.name === 'create_scheduled_release' && isRecord(tool.parameters)) {
    const properties = isRecord(tool.parameters.properties)
      ? tool.parameters.properties
      : {};
    args.release = inputFor(properties.release, 'release');
  }
  if (tool.name === 'manage_post_follow_up') args.brandId = 'brand-1';
  if (tool.name === 'update_scheduled_release')
    args.changes = { title: 'Example' };
  if (
    [
      'generate',
      'generate_content',
      'enhance_prompt',
      'transform_media',
      'generate_turbo_content',
      'draft_brand_voice_profile',
      'save_brand_voice_profile',
    ].includes(tool.name)
  )
    args.brandId = 'input-private';
  if (tool.name === 'storyboard_long_form') {
    args.action = 'get';
    args.runId = 'input-private';
  }
  if (tool.name === 'start_storyboard_long_form') {
    args.stage = 'presenter';
    args.inputHash = 'a'.repeat(64);
  }
  if (tool.name === 'storyboard_slideshow') {
    args.action = 'get';
    args.runId = 'input-private';
  }
  if (tool.name === 'start_storyboard_slideshow') {
    args.inputHash = 'a'.repeat(64);
  }
  if (tool.name === 'ad_versions') {
    args.action = 'get';
    args.runId = 'input-private';
  }
  if (tool.name === 'start_ad_versions') {
    args.action = 'retry';
    args.runId = 'input-private';
    args.versionId = 'input-private';
    args.credits = 1;
  }
  if (tool.name === 'storyboard_video') {
    args.action = 'get';
    args.runId = 'input-private';
  }
  if (tool.name === 'start_storyboard_video') {
    args.stage = 'final';
    args.shotIds = ['shot-1'];
    args.inputHash = 'a'.repeat(64);
  }
  if (tool.name === 'resolve_approval') args.decision = 'decline';
  return args;
}

/**
 * One case per listed tool; a merged tool has one per action, which runs the
 * original tool that action names.
 */
interface PresentationCase {
  args: Record<string, unknown>;
  label: string;
  name: string;
}

// `answer_approval` answers only with the proof its approval card holds, so a
// generic call is refused by design; tool-registry.approval.spec.ts covers it.
const CASES = getToolsForSurface('mcp').flatMap((tool): PresentationCase[] => {
  if (tool.name === 'answer_approval') return [];
  // The operator tools preview before they write and take typed arguments a
  // generic call cannot build; operator.tool.spec.ts covers their results.
  if (tool.name === 'get_operator' || tool.name === 'manage_operator')
    return [];
  const operations = getMcpCatalogOperations(tool.name);
  if (operations.length === 0)
    return [{ args: argsFor(tool), label: tool.name, name: tool.name }];
  return operations.flatMap((operation) => {
    const target = getToolByName(operation.executionName);
    return target
      ? [
          {
            args: { action: operation.action, input: argsFor(target) },
            label: `${tool.name}(action=${operation.action})`,
            name: tool.name,
          },
        ]
      : [];
  });
});

describe('MCP catalog presentation through the public registry', () => {
  it.each(CASES)(
    '$label keeps IDs in structured results and returns readable display text',
    async ({ args, name }) => {
      const registry = build();
      let result = (await registry.handleToolCall({
        name,
        arguments: args,
      })) as McpAppResult;
      // Publishing holds until the agent confirms with the person.
      if (result.structuredContent?.code === 'confirmation_required') {
        const confirmed = isRecord(args.input)
          ? { ...args, input: { ...args.input, confirmed: true } }
          : { ...args, confirmed: true };
        result = (await registry.handleToolCall({
          name,
          arguments: confirmed,
        })) as McpAppResult;
      }
      if (result.structuredContent?.code === 'approval_pending') {
        expect(result.structuredContent.approvalId).toBe('approval-private');
        // The review link names the approval it opens; the prose never does.
        const pending = result.content[0];
        expect(result.content).toHaveLength(1);
        expect(isRecord(pending) && String(pending.text)).toContain(
          `Continue in Genfeed: ${result.structuredContent.nextStepUrl}`,
        );
        expect(
          isRecord(pending) &&
            String(pending.text).replace(
              String(result.structuredContent.nextStepUrl),
              '',
            ),
        ).not.toContain('approval-private');
        result = (await registry.handleToolCall({
          name: 'resolve_approval',
          arguments: { approvalId: 'approval-private', decision: 'approve' },
        })) as McpAppResult;
      }
      const visible = result.content
        .flatMap((part) =>
          isRecord(part) && part.type === 'text' ? [part.text] : [],
        )
        .join('\n')
        .replace(/\]\([^)]*\)/g, ']');
      expect(result.isError, visible).not.toBe(true);
      expect(visible).toBeTruthy();
      expect(visible).not.toMatch(
        /result-private|org-private|user-private|approval-private|"id"\s*:|in the structured result/,
      );
      if (!['find_tools', 'resolve_approval'].includes(name))
        expect(result.structuredContent?.data).toBeDefined();
    },
  );
});
