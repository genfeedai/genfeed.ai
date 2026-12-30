import { describe, expect, it } from 'vitest';
import {
  AGENT_TURN_QUEUE,
  ALL_QUEUE_NAMES,
  BRAND_VISION_QUEUE,
  CONTEXT_EMBEDDING_QUEUE,
  CREDENTIAL_REFRESH_QUEUE,
  CREDIT_DEDUCTION_QUEUE,
  DEFAULT_QUEUE,
  HEYGEN_POLL_QUEUE,
  HIGGSFIELD_POLL_QUEUE,
  IMAGE_GENERATION_QUEUE,
  INSTAGRAM_COMMENT_DM_QUEUE,
  MEDIA_MODERATION_QUEUE,
  MEDIA_PERCEPTION_QUEUE,
  NOTIFICATION_DELIVERY_QUEUE,
  PLATFORM_SCHEDULE_QUEUE,
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  PROVIDER_PRICE_SYNC_TASKS,
  PUBLISH_SWEEP_QUEUE,
  REPLICATE_POLL_QUEUE,
  REPLICATE_WEBHOOK_QUEUE,
  SCHEDULED_PUBLISH_QUEUE,
  TURBO_REWRITE_QUEUE,
  VIDEO_COMPLETION_QUEUE,
  VOYAGER_POLL_QUEUE,
  WORKFLOW_BACKGROUND_QUEUE,
  WORKFLOW_EXECUTION_QUEUE,
} from './queue-names.constant';

describe('queue-names.constant', () => {
  it('preserves the Redis queue names already in production', () => {
    // These string values are wire-level contracts: changing one orphans
    // in-flight jobs in Redis. Lock them down.
    expect(DEFAULT_QUEUE).toBe('default');
    expect(CONTEXT_EMBEDDING_QUEUE).toBe('context-embedding');
    expect(HEYGEN_POLL_QUEUE).toBe('heygen-poll');
    expect(NOTIFICATION_DELIVERY_QUEUE).toBe('notification-delivery');
    expect(REPLICATE_POLL_QUEUE).toBe('replicate-poll');
    expect(REPLICATE_WEBHOOK_QUEUE).toBe('replicate-webhook');
    expect(HIGGSFIELD_POLL_QUEUE).toBe('higgsfield-poll');
    expect(VOYAGER_POLL_QUEUE).toBe('voyager-poll');
    expect(IMAGE_GENERATION_QUEUE).toBe('image-generation');
    expect(CREDENTIAL_REFRESH_QUEUE).toBe('credential-refresh');
    expect(CREDIT_DEDUCTION_QUEUE).toBe('credit-deduction');
    expect(WORKFLOW_EXECUTION_QUEUE).toBe('workflow-execution');
    expect(PLATFORM_SYSTEM_WORKFLOW_QUEUE).toBe('platform-system-workflow');
    expect(WORKFLOW_BACKGROUND_QUEUE).toBe('workflow-background');
    expect(AGENT_TURN_QUEUE).toBe('agent-turn');
    expect(SCHEDULED_PUBLISH_QUEUE).toBe('scheduled-publish');
    expect(MEDIA_PERCEPTION_QUEUE).toBe('media-perception');
    expect(MEDIA_MODERATION_QUEUE).toBe('media-moderation');
    expect(BRAND_VISION_QUEUE).toBe('brand-vision');
    expect(TURBO_REWRITE_QUEUE).toBe('turbo-rewrite');
    expect(VIDEO_COMPLETION_QUEUE).toBe('video-completion');
    expect(INSTAGRAM_COMMENT_DM_QUEUE).toBe('instagram-comment-dm');
  });

  it('preserves the platform schedule queue and price sync task names', () => {
    expect(PLATFORM_SCHEDULE_QUEUE).toBe('system-sweeps');
    expect(PUBLISH_SWEEP_QUEUE).toBe('publish-sweeps');
    expect(PROVIDER_PRICE_SYNC_TASKS).toEqual({
      fal: 'fal-model-discovery',
      higgsfield: 'higgsfield-model-discovery',
      replicate: 'replicate-model-discovery',
    });
  });

  it('lists every queue exactly once', () => {
    expect(ALL_QUEUE_NAMES.length).toBeGreaterThan(0);
    expect(new Set(ALL_QUEUE_NAMES).size).toBe(ALL_QUEUE_NAMES.length);
  });

  it('contains only non-empty string names', () => {
    for (const name of ALL_QUEUE_NAMES) {
      expect(typeof name).toBe('string');
      expect(name.length).toBeGreaterThan(0);
    }
  });
});
