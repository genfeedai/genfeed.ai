import { describe, expect, it } from 'vitest';
import {
  AGENT_ACTION_CLASS,
  getAgentActionClass,
  getVisualGenerationReviewType,
  isMcpAgentConfirmedTool,
  isMcpApprovalSkippable,
  resolveEffectiveMutationPolicy,
} from './agent-action-class';
import { getDeclaredMutationPolicy } from './mutation-policy';
import { getToolByName } from './tool-registry';

describe('getAgentActionClass', () => {
  it('classifies URL prefill as a brand-context write with mode-aware approval', () => {
    expect(getAgentActionClass('scan_brand_url')).toBe(
      AGENT_ACTION_CLASS.BRAND_CONTEXT,
    );
    expect(getDeclaredMutationPolicy('scan_brand_url')).toBe('direct');
    expect(
      resolveEffectiveMutationPolicy('scan_brand_url', 'manual', 'direct'),
    ).toBe('approval-required');
    expect(
      resolveEffectiveMutationPolicy('scan_brand_url', 'auto', 'direct'),
    ).toBe('direct');
  });
  it('applies existing brand-context confirmation rules to saved onboarding answers', () => {
    expect(getAgentActionClass('save_onboarding_answers')).toBe(
      AGENT_ACTION_CLASS.BRAND_CONTEXT,
    );
    expect(getDeclaredMutationPolicy('save_onboarding_answers')).toBe('direct');
    expect(
      resolveEffectiveMutationPolicy(
        'save_onboarding_answers',
        'manual',
        'direct',
      ),
    ).toBe('approval-required');
    expect(
      resolveEffectiveMutationPolicy(
        'save_onboarding_answers',
        'auto',
        'direct',
      ),
    ).toBe('direct');
  });

  it('classifies URL brand creation as brand context', () => {
    expect(getAgentActionClass('create_brand_from_url')).toBe(
      AGENT_ACTION_CLASS.BRAND_CONTEXT,
    );
  });
  it('classifies media generation as credit-spending', () => {
    expect(getAgentActionClass('generate')).toBe(
      AGENT_ACTION_CLASS.CREDIT_SPENDING,
    );
  });

  it('asks before re-cutting a clip in Manual mode and not in Auto', () => {
    expect(getAgentActionClass('edit_clip')).toBe(
      AGENT_ACTION_CLASS.CREDIT_SPENDING,
    );
    expect(
      resolveEffectiveMutationPolicy('edit_clip', 'manual', 'direct'),
    ).toBe('approval-required');
    expect(resolveEffectiveMutationPolicy('edit_clip', 'auto', 'direct')).toBe(
      'direct',
    );
  });

  it('classifies brand voice/memory/knowledge/strategy writes as brand-context', () => {
    expect(getAgentActionClass('save_brand_voice_profile')).toBe(
      AGENT_ACTION_CLASS.BRAND_CONTEXT,
    );
    expect(getAgentActionClass('capture_memory')).toBe(
      AGENT_ACTION_CLASS.BRAND_CONTEXT,
    );
    expect(getAgentActionClass('capture_knowledge')).toBe(
      AGENT_ACTION_CLASS.BRAND_CONTEXT,
    );
    expect(getAgentActionClass('update_strategy_state')).toBe(
      AGENT_ACTION_CLASS.BRAND_CONTEXT,
    );
    expect(getAgentActionClass('save_content_agent')).toBe(
      AGENT_ACTION_CLASS.BRAND_CONTEXT,
    );
    expect(getAgentActionClass('create_brand')).toBe(
      AGENT_ACTION_CLASS.BRAND_CONTEXT,
    );
  });

  it('classifies sends/publishes/schedules as outbound', () => {
    expect(getAgentActionClass('send_social_dm')).toBe(
      AGENT_ACTION_CLASS.OUTBOUND,
    );
    expect(getAgentActionClass('schedule_post')).toBe(
      AGENT_ACTION_CLASS.OUTBOUND,
    );
    expect(getAgentActionClass('start_outreach_sequence')).toBe(
      AGENT_ACTION_CLASS.OUTBOUND,
    );
  });

  it('falls back to gated for tools already approval-required and not otherwise classified', () => {
    expect(getDeclaredMutationPolicy('install_official_workflow')).toBe(
      'approval-required',
    );
    expect(getAgentActionClass('install_official_workflow')).toBe(
      AGENT_ACTION_CLASS.GATED,
    );
  });

  it('leaves mundane direct writes unclassified', () => {
    expect(getAgentActionClass('record_external_publication')).toBeUndefined();
    expect(
      resolveEffectiveMutationPolicy(
        'record_external_publication',
        'manual',
        'direct',
      ),
    ).toBe('direct');
    expect(getAgentActionClass('create_chat')).toBeUndefined();
    expect(getAgentActionClass('tag_social_conversation')).toBeUndefined();
  });

  it('reviews visual generate calls on the docked review card', () => {
    expect(getVisualGenerationReviewType('generate', { type: 'image' })).toBe(
      'image',
    );
    expect(getVisualGenerationReviewType('generate', { type: 'video' })).toBe(
      'video',
    );
  });

  it('keeps voice, music, untyped generate and other tools on the generic card', () => {
    expect(
      getVisualGenerationReviewType('generate', { type: 'voice' }),
    ).toBeUndefined();
    expect(
      getVisualGenerationReviewType('generate', { type: 'music' }),
    ).toBeUndefined();
    expect(getVisualGenerationReviewType('generate', {})).toBeUndefined();
    expect(
      getVisualGenerationReviewType('generate', undefined),
    ).toBeUndefined();
    // Avatar identity generation is credit-spending but has no `prompt` —
    // it stays on the generic mutation-approval card, not this one.
    expect(
      getVisualGenerationReviewType('generate_as_identity', { type: 'image' }),
    ).toBeUndefined();
  });
});

describe('resolveEffectiveMutationPolicy — #4672 confirmation matrix', () => {
  it.each(['auto', 'manual', 'plan', undefined] as const)(
    'preserves every explicit approval-required policy in %s',
    (mode) => {
      for (const tool of [
        'generate',
        'save_brand_voice_profile',
        'create_brand',
        'create_chat',
        'schedule_post',
      ])
        expect(
          resolveEffectiveMutationPolicy(tool, mode, 'approval-required'),
        ).toBe('approval-required');
    },
  );
  it('fails closed for unknown runtime modes', () => {
    expect(
      resolveEffectiveMutationPolicy(
        'generate',
        'corrupt' as 'manual',
        'direct',
      ),
    ).toBe('approval-required');
  });
  it('Manual confirms credit-spending, brand-context, gated, and outbound', () => {
    expect(resolveEffectiveMutationPolicy('generate', 'manual', 'direct')).toBe(
      'approval-required',
    );
    expect(
      resolveEffectiveMutationPolicy(
        'save_brand_voice_profile',
        'manual',
        'direct',
      ),
    ).toBe('approval-required');
    expect(
      resolveEffectiveMutationPolicy(
        'create_brand',
        'manual',
        'approval-required',
      ),
    ).toBe('approval-required');
    expect(
      resolveEffectiveMutationPolicy('schedule_post', 'manual', 'direct'),
    ).toBe('approval-required');
  });

  it('Auto executes direct credit-spending and brand-context while preserving existing gates', () => {
    expect(resolveEffectiveMutationPolicy('generate', 'auto', 'direct')).toBe(
      'direct',
    );
    expect(
      resolveEffectiveMutationPolicy(
        'save_brand_voice_profile',
        'auto',
        'direct',
      ),
    ).toBe('direct');
    expect(
      resolveEffectiveMutationPolicy(
        'create_brand',
        'auto',
        'approval-required',
      ),
    ).toBe('approval-required');
  });

  it('Auto still confirms outbound', () => {
    expect(
      resolveEffectiveMutationPolicy('schedule_post', 'auto', 'direct'),
    ).toBe('approval-required');
    expect(
      resolveEffectiveMutationPolicy(
        'send_social_dm',
        'auto',
        'approval-required',
      ),
    ).toBe('approval-required');
  });

  it('Plan (running its approved steps) behaves like Auto except outbound', () => {
    expect(resolveEffectiveMutationPolicy('generate', 'plan', 'direct')).toBe(
      'direct',
    );
    expect(
      resolveEffectiveMutationPolicy('schedule_post', 'plan', 'direct'),
    ).toBe('approval-required');
  });

  it('leaves an unclassified tool at its declared policy in every mode', () => {
    expect(
      resolveEffectiveMutationPolicy('create_chat', 'manual', 'direct'),
    ).toBe('direct');
    expect(
      resolveEffectiveMutationPolicy('create_chat', 'auto', 'direct'),
    ).toBe('direct');
  });

  it('leaves the declared policy untouched with no mode at all (MCP, CLI, a recurring task — #4672 modes are a per-thread concept)', () => {
    expect(
      resolveEffectiveMutationPolicy('generate', undefined, 'direct'),
    ).toBe('direct');
    expect(
      resolveEffectiveMutationPolicy(
        'create_brand',
        undefined,
        'approval-required',
      ),
    ).toBe('approval-required');
  });
});

it('keeps credential linking outside native publication approval classes', () => {
  expect(
    getAgentActionClass('link_external_publication_credential'),
  ).toBeUndefined();
});

describe('isMcpApprovalSkippable', () => {
  it('lets the setting waive plain credit spenders', () => {
    for (const toolName of [
      'generate',
      'transform_media',
      'generate_turbo_content',
      'generate_ad_pack',
    ]) {
      expect(isMcpApprovalSkippable(toolName)).toBe(true);
    }
  });

  it('keeps outbound, brand-context, workflow and unclassified writes queued', () => {
    for (const toolName of [
      'create_scheduled_release',
      'control_scheduled_release',
      'schedule_post',
      'send_social_dm',
      'create_brand',
      'publish_article',
      'execute_workflow',
      'resolve_approval',
      'get_brands',
    ]) {
      expect(isMcpApprovalSkippable(toolName)).toBe(false);
    }
  });
});

describe('isMcpAgentConfirmedTool', () => {
  it('names the publishing tools the agent confirms with the person', () => {
    for (const toolName of [
      'create_scheduled_release',
      'update_scheduled_release',
      'control_scheduled_release',
      'publish_article',
    ]) {
      expect(isMcpAgentConfirmedTool(toolName)).toBe(true);
    }
  });

  it('leaves credit spenders, messages and reads to the approvals queue', () => {
    for (const toolName of [
      'generate',
      'send_social_dm',
      'send_newsletter',
      'get_brands',
    ]) {
      expect(isMcpAgentConfirmedTool(toolName)).toBe(false);
    }
  });
});

describe('outbound tools that can also turn something off', () => {
  const resolve = (
    mode: 'auto' | 'manual' | 'plan' | undefined,
    action: string,
  ) =>
    resolveEffectiveMutationPolicy(
      'manage_livestream_bot',
      mode,
      getDeclaredMutationPolicy('manage_livestream_bot'),
      { action },
    );

  it('asks before anything that reaches live chat, in every mode', () => {
    for (const mode of ['auto', 'manual', 'plan', undefined] as const) {
      for (const action of [
        'start_session',
        'resume_session',
        'set_override',
        'send_now',
      ]) {
        expect(resolve(mode, action)).toBe('approval-required');
      }
    }
  });

  it('runs turning the bot off at once, in every mode', () => {
    for (const mode of ['auto', 'manual', 'plan', undefined] as const) {
      expect(resolve(mode, 'pause_session')).toBe('direct');
      expect(resolve(mode, 'stop_session')).toBe('direct');
    }
  });

  it('classifies every operation the tool accepts', () => {
    const schema = getToolByName('manage_livestream_bot')?.parameters as {
      properties: { action: { enum: string[] } };
    };

    expect(
      Object.fromEntries(
        schema.properties.action.enum.map((action) => [
          action,
          resolve('auto', action),
        ]),
      ),
    ).toEqual({
      pause_session: 'direct',
      resume_session: 'approval-required',
      send_now: 'approval-required',
      set_override: 'approval-required',
      start_session: 'approval-required',
      stop_session: 'direct',
    });
  });

  it('asks when the action argument is missing or unknown', () => {
    expect(resolve('auto', 'something_else')).toBe('approval-required');
    expect(
      resolveEffectiveMutationPolicy(
        'manage_livestream_bot',
        'auto',
        'approval-required',
      ),
    ).toBe('approval-required');
  });
});
