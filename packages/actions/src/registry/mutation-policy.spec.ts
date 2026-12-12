import { describe, expect, it } from 'vitest';
import { getActionDefinition } from './action-registry';
import { CURATED_ACTION_CATALOG } from './curated-action-catalog';
import { isMcpCatalogToolName } from './mcp-catalog-calls';
import {
  getDeclaredMutationPolicy,
  isApprovalRequiredToolName,
  isReadOnlyToolName,
  MUTATION_POLICY_BY_NAME,
  toolRequiresMutationPolicy,
} from './mutation-policy';
import { ALL_TOOLS, getToolByName } from './tool-registry';

const MCP_QUEUED_WRITES = [
  'analyze_clipper_project',
  'approve_social_draft',
  'control_scheduled_release',
  'create_ad_remix_workflow',
  'create_article_draft',
  'publish_article',
  'create_clipper_project_from_youtube',
  'create_instagram_remix_workflow',
  'create_post',
  'create_scheduled_release',
  'run_clipper',
  'generate_turbo_content',
  'install_skills_pro_skill',
  'post_social_reply',
  'send_social_dm',
  'skip_brand_interview_question',
  'start_brand_interview',
  'submit_brand_interview_answer',
  'update_scheduled_release',
] as const;

describe('mutation policy map', () => {
  it('manages campaign context directly while publishing still requires approval', () => {
    expect(getToolByName('manage_campaign')).toMatchObject({
      creditCost: 0,
      mutationPolicy: 'direct',
      requiredRole: 'user',
      toolset: 'content',
    });
    for (const name of [
      'create_scheduled_release',
      'update_scheduled_release',
      'control_scheduled_release',
    ]) {
      expect(getToolByName(name)?.mutationPolicy).toBe('approval-required');
    }
  });

  it('preserves direct free upload and read-only channel-check semantics', () => {
    for (const name of ['request_media_upload', 'complete_media_upload'])
      expect(getToolByName(name)?.mutationPolicy).toBe('direct');
    expect(getToolByName('check_channel')?.mutationPolicy).toBeUndefined();
  });
  it('queues Library trash and folder deletion for approval, other Library edits run directly', () => {
    for (const name of ['trash_assets', 'delete_library_folder'])
      expect(isApprovalRequiredToolName(name)).toBe(true);
    for (const name of [
      'rename_assets',
      'move_assets_to_folder',
      'tag_assets',
      'restore_assets',
      'create_library_folder',
      'rename_library_folder',
    ])
      expect(getToolByName(name)?.mutationPolicy).toBe('direct');
    expect(toolRequiresMutationPolicy('get_library_folders')).toBe(false);
    // The merged tool carries the strictest policy of its actions.
    expect(getToolByName('upload_media')?.mutationPolicy).toBe(
      'approval-required',
    );
  });
  it('creates brands directly and reads scan status without mutation', () => {
    expect(getToolByName('create_brand_from_url')).toMatchObject({
      creditCost: 1,
      mutationPolicy: 'direct',
    });
    expect(getToolByName('get_brand_scan_status')).toMatchObject({
      creditCost: 0,
    });
    expect(toolRequiresMutationPolicy('get_brand_scan_status')).toBe(false);
  });
  it('opens existing videos in the Editor as a free direct write', () => {
    expect(getToolByName('open_in_editor')).toMatchObject({
      creditCost: 0,
      mutationPolicy: 'direct',
      toolset: 'editor',
    });
    expect(isReadOnlyToolName('open_in_editor')).toBe(false);
    expect(toolRequiresMutationPolicy('open_in_editor')).toBe(true);
  });

  it('exposes Storyboard capabilities as a free read-only MCP tool', () => {
    expect(getToolByName('storyboard_run_capabilities')).toMatchObject({
      creditCost: 0,
    });
    expect(isReadOnlyToolName('storyboard_run_capabilities')).toBe(true);
    expect(toolRequiresMutationPolicy('storyboard_run_capabilities')).toBe(
      false,
    );
  });

  it('classifies durable work-object presentation as a write', () => {
    expect(toolRequiresMutationPolicy('present_work_object')).toBe(true);
    expect(getToolByName('present_work_object')?.mutationPolicy).toBe('direct');
  });

  it('declares a policy for every canonical write tool', () => {
    const missing = ALL_TOOLS.filter(
      (tool) =>
        toolRequiresMutationPolicy(tool.name) &&
        !isMcpCatalogToolName(tool.name) &&
        getDeclaredMutationPolicy(tool.name) === undefined,
    ).map((tool) => tool.name);
    expect(missing).toEqual([]);
  });

  it('does not declare a policy for read-only tools', () => {
    const extras = ALL_TOOLS.filter(
      (tool) =>
        !toolRequiresMutationPolicy(tool.name) &&
        getDeclaredMutationPolicy(tool.name) !== undefined,
    ).map((tool) => tool.name);
    expect(extras).toEqual([]);
  });

  it('only names cataloged actions', () => {
    const catalogNames = new Set<string>(
      CURATED_ACTION_CATALOG.map((entry) => entry.name),
    );
    const unknown = Object.keys(MUTATION_POLICY_BY_NAME).filter(
      (name) => !catalogNames.has(name),
    );
    expect(unknown).toEqual([]);
  });

  it('stamps the declared policy onto canonical write tools', () => {
    for (const [name, policy] of Object.entries(MUTATION_POLICY_BY_NAME)) {
      expect(getToolByName(name)?.mutationPolicy, name).toBe(policy);
    }
    expect(getToolByName('get_account')?.mutationPolicy).toBeUndefined();
    expect(getToolByName('resolve_approval')?.mutationPolicy).toBeUndefined();
    expect(getActionDefinition('create_post')?.approval).toBe('required');
    expect(getActionDefinition('generate')?.approval).toBe('none');
  });

  it('keeps the MCP queued write set approval-required', () => {
    for (const name of MCP_QUEUED_WRITES) {
      expect(isApprovalRequiredToolName(name), name).toBe(true);
      expect(getToolByName(name)?.mutationPolicy, name).toBe(
        'approval-required',
      );
    }
  });
});

describe('discovery meta tools', () => {
  it('treats every find_-prefixed tool as read-only', () => {
    expect(isReadOnlyToolName('find_tools')).toBe(true);
    expect(toolRequiresMutationPolicy('find_tools')).toBe(false);
  });

  it('treats every describe_-prefixed tool as read-only', () => {
    expect(isReadOnlyToolName('describe_anything')).toBe(true);
    expect(toolRequiresMutationPolicy('describe_anything')).toBe(false);
  });

  it('treats the discovery tool as read-only with no declared policy', () => {
    for (const name of ['find_tools']) {
      expect(isReadOnlyToolName(name), name).toBe(true);
      expect(toolRequiresMutationPolicy(name), name).toBe(false);
      expect(getDeclaredMutationPolicy(name), name).toBeUndefined();
      expect(getToolByName(name)?.mutationPolicy, name).toBeUndefined();
    }
  });
});

it('records external publication directly', () => {
  expect(getDeclaredMutationPolicy('record_external_publication')).toBe(
    'direct',
  );
});

it('declares account recovery a free direct mutation', () => {
  expect(
    getDeclaredMutationPolicy('link_external_publication_credential'),
  ).toBe('direct');
  expect(getToolByName('link_external_publication_credential')).toMatchObject({
    creditCost: 0,
    mutationPolicy: 'direct',
    toolset: 'content',
  });
});
