/**
 * Files that set a publisher-owned post state directly, with how many writes
 * each holds (#11692). Entries may only shrink: a count is lowered, or its
 * file removed, when a write goes; see check-post-execution-state-writes.ts.
 */
export const POST_EXECUTION_STATE_WRITE_BASELINE: Readonly<
  Record<string, number>
> = {
  'apps/server/api/src/collections/content-performance/services/variation-group-scoring.service.ts': 1,
  'apps/server/api/src/collections/posts/controllers/operations/posts-generation.controller.ts': 1,
  'apps/server/api/src/collections/posts/services/post-account-generation-runner.service.ts': 2,
  'apps/server/api/src/collections/posts/services/post-account-generation.service.ts': 5,
  'apps/server/api/src/collections/posts/services/post-publication-capture.write.ts': 1,
  'apps/server/api/src/collections/posts/services/post-publication-credential-link.write.ts': 1,
  'apps/server/api/src/collections/posts/services/post-publication-insights.read.ts': 1,
  'apps/server/api/src/collections/posts/services/post-thread-generation.service.ts': 1,
  'apps/server/api/src/collections/posts/services/post-youtube-upload.util.ts': 2,
  'apps/server/api/src/services/agent-orchestrator/tools/agent-onboarding-tool-handler.service.ts': 1,
  'apps/server/api/src/services/integrations/facebook/services/facebook-live-post.service.ts': 1,
  'apps/server/api/src/services/integrations/publishers/base-publisher.service.ts': 4,
  'apps/server/api/src/services/integrations/publishers/bluesky-publisher.service.ts': 2,
  'apps/server/api/src/services/integrations/publishers/mastodon-publisher.service.ts': 3,
  'apps/server/api/src/services/integrations/publishers/threads-publisher.service.ts': 3,
  'apps/server/api/src/services/integrations/publishers/twitter-publisher.service.ts': 3,
  'apps/server/workers/src/crons/posts/cron.manual-post-reminders.service.ts': 1,
  'apps/server/workers/src/services/thread-comment-delivery.service.ts': 1,
};
