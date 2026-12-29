/**
 * Specs that were already mock-interaction-heavy when the guard landed.
 * Entries may only shrink; see check-mock-interaction-specs.ts.
 */
export const MOCK_INTERACTION_SPEC_BASELINE: readonly string[] = [
  'apps/web/app/(onboarding)/onboarding/(wizard)/brand/brand-content.behavior.test.tsx',
  // keep: Navigation is the behaviour: each router.replace or push is the redirect the route performs.
  'apps/web/app/(onboarding)/onboarding/(wizard)/page.test.tsx',
  // keep: The effect is opening the linked asset through the page callback; the alert for a failed lookup is asserted by role.
  'apps/web/app/(protected)/[orgSlug]/[brandSlug]/library/assets/asset-deep-link.test.tsx',
  'apps/web/app/(protected)/[orgSlug]/[brandSlug]/library/voices/library-voices-page.test.tsx',
  // keep: The hook returns no data: it subscribes to the scoped inbox event and calls back with a debounced refresh and the sync result.
  'apps/web/app/(protected)/[orgSlug]/[brandSlug]/messages/use-messages-realtime.test.ts',
  'apps/web/app/(protected)/[orgSlug]/[brandSlug]/workspace/workspace-task-composer.test.tsx',
  // keep: Navigation is the behaviour: each router.replace or push is the redirect the route performs.
  'apps/web/app/(protected)/[orgSlug]/~/agent/AgentWorkspaceLayoutClient.spec.tsx',
  'apps/web/app/(protected)/[orgSlug]/~/settings/(pages)/organization/subscription/upgrade-plan.test.tsx',
  'apps/web/app/(protected)/admin/content/tags/tags-list.test.tsx',
  'apps/web/app/(protected)/admin/content/folders/folders-list.test.tsx',
  // keep: Navigation is the behaviour: each router.replace or push is the redirect the route performs.
  'apps/web/app/(protected)/root-resolver-client.test.tsx',
  // keep: The effect is opening the remix dialog for the linked post and stripping the param with router.replace.
  'apps/web/src/features/analytics/posts-list/posts-content.test.tsx',
  // keep: The scroll is the behaviour: scrollIntoView is the DOM effect, and jsdom has no layout to read back.
  'apps/web/src/features/settings/search/use-settings-navigation.test.ts',
  'apps/web/src/components/analytics/AnalyticsOrganizationSync.test.tsx',
  'apps/web/src/components/analytics/AnalyticsPublicRouteSync.test.tsx',
  'apps/web/src/features/agents/campaigns/AgentCampaignNewPage.test.tsx',
  'apps/web/src/features/studio/playground/hooks/useStudioPendingPreviews.test.ts',
  'apps/web/src/features/studio/playground/hooks/useStudioPlaygroundDraft.test.ts',
  // keep: The modal requests nothing while closed and queries the videos service for the brand when opened; the requests are the behaviour.
  'apps/web/src/features/trends/list/components/HookRemixModal.test.tsx',
  // keep: The analytics event is the behaviour: which event is emitted, and when.
  'apps/web/src/lib/analytics/workflow-run-tracker.test.ts',
  'apps/web/src/lib/api/workflows.test.ts',
  'apps/docs/tests/posthog-client.test.ts',
  'apps/extension/tests/background-action-routing.test.ts',
  'apps/extension/tests/content-publication-lifecycle.test.ts',
  // keep: The analytics event is the behaviour: which event is emitted, and when.
  'apps/extension/tests/error-tracking.service.test.ts',
  // keep: The logger's output is the behaviour: what reaches the console and Sentry, with which tags and fingerprint.
  'apps/extension/tests/logger.util.test.ts',
  'apps/extension/tests/reply-media.test.ts',
  'apps/server/api/src/analytics/services/analytics-social-collection.service.spec.ts',
  'apps/server/api/src/analytics/services/analytics-twitter-collection.service.spec.ts',
  'apps/server/api/src/auth/better-auth/better-auth-rate-limit.util.spec.ts',
  'apps/server/api/src/auth/better-auth/listeners/user-provisioning.listener.spec.ts',
  'apps/server/api/src/collections/ad-performance/services/ad-performance.service.tenant.spec.ts',
  'apps/server/api/src/collections/ad-watched-advertisers/services/ad-watched-advertisers.service.spec.ts',
  'apps/server/api/src/collections/agent-campaigns/services/campaign-runtime-smoke.spec.ts',
  'apps/server/api/src/collections/agent-strategies/services/agent-strategy-autopilot-execution.service.spec.ts',
  'apps/server/api/src/collections/agent-strategies/services/agent-strategy-autopilot.service.spec.ts',
  'apps/server/api/src/collections/articles/controllers/operations/articles-operations.controller.spec.ts',
  'apps/server/api/src/collections/articles/services/articles-content.service.generated-tags.spec.ts',
  // keep: Orchestration order: prompt, model, review, tags, persistence.
  'apps/server/api/src/collections/articles/services/articles-content.service.orchestration.spec.ts',
  'apps/server/api/src/collections/assets/controllers/operations/assets-operations.controller.spec.ts',
  'apps/server/api/src/collections/assets/services/asset-ingestion.service.spec.ts',
  'apps/server/api/src/collections/bots/services/bots-livestream-delivery.service.spec.ts',
  'apps/server/api/src/collections/brands/services/brand-from-url.service.spec.ts',
  'apps/server/api/src/collections/brands/services/brand-relocation.service.spec.ts',
  'apps/server/api/src/collections/clipper-projects/clipper-projects.service.spec.ts',
  'apps/server/api/src/collections/clipper-projects/services/clipper-analysis-workflow.service.spec.ts',
  'apps/server/api/src/collections/clipper-projects/services/clipper-continuity-workflow.service.spec.ts',
  'apps/server/api/src/collections/clipper-projects/services/clipper-factory-workflow.service.spec.ts',
  'apps/server/api/src/collections/clipper-projects/services/clipper-library-link.service.spec.ts',
  'apps/server/api/src/collections/clipper-projects/services/clipper-project-ingestion.service.spec.ts',
  // keep: The effects are the behaviour: which media stage is queued next and what is persisted on the clip.
  'apps/server/api/src/collections/clipper-projects/services/raw-cut-clip-completion.service.spec.ts',
  'apps/server/api/src/collections/content-learning/services/learning-experiment-evidence.service.spec.ts',
  'apps/server/api/src/collections/content-learning/services/learning-release.service.spec.ts',
  'apps/server/api/src/collections/content-runs/services/brand-remix-source-media.service.spec.ts',
  'apps/server/api/src/collections/editor-projects/services/editor-render.service.spec.ts',
  'apps/server/api/src/collections/evaluations/services/evaluations-cache-invalidation.spec.ts',
  'apps/server/api/src/collections/images/controllers/upload/images-uploads.controller.spec.ts',
  // keep: Funding and dispatch: what is charged, retained or sent to the provider for a generation is the behaviour.
  'apps/server/api/src/collections/images/services/image-reframe.service.spec.ts',
  'apps/server/api/src/collections/images/services/image-upscale.service.spec.ts',
  'apps/server/api/src/collections/images/services/providers/crun-image-generation-provider.adapter.spec.ts',
  'apps/server/api/src/collections/ingredients/controllers/ingredients-operations.controller.spec.ts',
  'apps/server/api/src/collections/long-form-deliveries/services/long-form-deliveries.service.spec.ts',
  'apps/server/api/src/collections/optimizers/services/optimizers-cadence-budget.spec.ts',
  'apps/server/api/src/collections/organizations/controllers/organizations-members.controller.authorization.spec.ts',
  'apps/server/api/src/collections/organizations/controllers/organizations-settings.controller.spec.ts',
  'apps/server/api/src/collections/organizations/services/organizations.service.spec.ts',
  'apps/server/api/src/collections/outliers/services/breakout-text-output-generation.service.spec.ts',
  'apps/server/api/src/collections/outreach-campaigns/services/outreach-campaign-target-operations.service.spec.ts',
  'apps/server/api/src/collections/prompts/services/prompt-transformation.service.spec.ts',
  'apps/server/api/src/collections/social-sources/services/social-sources.service.spec.ts',
  'apps/server/api/src/collections/source-posts/services/source-posts.service.spec.ts',
  'apps/server/api/src/collections/trends/services/modules/trend-fetch.service.spec.ts',
  'apps/server/api/src/collections/trends/services/modules/trend-video.service.spec.ts',
  'apps/server/api/src/collections/turbo-projects/services/turbo-project-idea-generation.service.spec.ts',
  'apps/server/api/src/collections/turbo-projects/services/turbo-project-scheduling.service.spec.ts',
  'apps/server/api/src/collections/turbo-projects/services/turbo-projects.service.spec.ts',
  'apps/server/api/src/collections/users/controllers/users.controller.spec.ts',
  'apps/server/api/src/collections/videos/controllers/batch-interpolation.controller.spec.ts',
  'apps/server/api/src/collections/videos/controllers/captions/videos-captions.controller.spec.ts',
  'apps/server/api/src/collections/videos/services/crun-video-generation.service.spec.ts',
  // keep: Funding and dispatch: what is charged, retained or sent to the provider for a generation is the behaviour.
  'apps/server/api/src/collections/videos/services/video-generation-provider-dispatch.service.spec.ts',
  'apps/server/api/src/collections/videos/services/video-reference-mentions.integration.spec.ts',
  'apps/server/api/src/collections/visual-projects/services/visual-project-dispatch.service.spec.ts',
  // keep: Billing and dispatch: what is held, charged and sent to the provider (platform key, BYOK key, own account) is the behaviour.
  'apps/server/api/src/collections/voices/services/voice-generation.service.spec.ts',
  'apps/server/api/src/collections/workflows/controllers/workflow-execution.controller.spec.ts',
  'apps/server/api/src/collections/workflows/services/workflow-execution-queue.service.spec.ts',
  'apps/server/api/src/collections/workflows/services/workflow-execution-runner.service.spec.ts',
  'apps/server/api/src/collections/workflows/services/workflow-executor.service.spec.ts',
  'apps/server/api/src/collections/workflows/services/workflow-lip-sync-executor-registrar.service.spec.ts',
  'apps/server/api/src/collections/workflows/services/workflow-platform-seed-reconcile.scheduled.spec.ts',
  'apps/server/api/src/collections/workflows/services/workflow-review-gate.service.spec.ts',
  // keep: The call is the behaviour: it registers and removes BullMQ job schedulers and binds the schedule to its principal; no returned value shows either.
  'apps/server/api/src/collections/workflows/services/workflow-template-seeder.service.spec.ts',
  'apps/server/api/src/endpoints/admin/warmup-accounts/warmup-preparation.service.spec.ts',
  'apps/server/api/src/endpoints/admin/warmup-accounts/warmup-workspace.spec.ts',
  'apps/server/api/src/helpers/decorators/log/log-method.decorator.spec.ts',
  'apps/server/api/src/helpers/utils/reference/reference.util.spec.ts',
  'apps/server/api/src/seeds/self-hosted-seed.service.spec.ts',
  'apps/server/api/src/services/ads-gateway/ads-gateway.controller.spec.ts',
  'apps/server/api/src/services/agent-generation-gateway/agent-endpoint-invoker.service.spec.ts',
  'apps/server/api/src/services/agent-orchestrator/agent-orchestrator-ui-action-mutation.service.spec.ts',
  'apps/server/api/src/services/agent-orchestrator/agent-orchestrator.controller.spec.ts',
  'apps/server/api/src/services/agent-orchestrator/agent-turn-first-signal.spec.ts',
  // keep: Security guard (#6689): the principal bound to a saved schedule is the argument of the call; forged or foreign principals must reach persistence unbound.
  'apps/server/api/src/services/agent-orchestrator/tools/agent-workflow-tool-schedule-principal.spec.ts',
  'apps/server/api/src/services/agent-source-ingest/agent-source-ingest.service.spec.ts',
  'apps/server/api/src/services/branded-text-generation/branded-text-generation.service.spec.ts',
  'apps/server/api/src/services/email-product-signals/email-product-signals.service.spec.ts',
  'apps/server/api/src/services/harness/harness-winner-promotion.service.spec.ts',
  'apps/server/api/src/services/integrations/crun/crun-generation-lifecycle.spec.ts',
  'apps/server/api/src/services/integrations/llm/llm-dispatcher.service.spec.ts',
  'apps/server/api/src/services/integrations/replicate/replicate.contract.spec.ts',
  'apps/server/api/src/services/media-localization/media-localization.service.spec.ts',
  'apps/server/api/src/services/media-urls/media-derivative-preparation.service.spec.ts',
  'apps/server/api/src/services/media-urls/media-variant-recovery.service.spec.ts',
  'apps/server/api/src/services/notifications/workflow-notifications/workflow-notification-delivery.service.spec.ts',
  'apps/server/api/src/services/research-access/research-collection-runner.service.spec.ts',
  'apps/server/api/src/services/turbo-run/turbo-run-autonomous-review.spec.ts',
  'apps/server/api/src/services/turbo-run/turbo-run-creation.service.spec.ts',
  'apps/server/api/src/services/turbo-run/turbo-run-review.service.spec.ts',
  'apps/server/api/src/services/turbo-run/turbo-run.service.spec.ts',
  'apps/server/api/src/services/uploads/presigned-upload.service.spec.ts',
  'apps/server/api/src/services/video-completion/video-completion.service.spec.ts',
  'apps/server/api/src/shared/services/base/base.service.spec.ts',
  'apps/server/discord/src/services/__tests__/discord-bot-manager.service.spec.ts',
  'apps/server/discord/src/services/discord-bot-manager.commands.spec.ts',
  'apps/server/files/src/processors/video.processor.spec.ts',
  'apps/server/files/src/queues/video-queue.service.spec.ts',
  // keep: A facade whose only behaviour is routing each method to the right sub-service.
  'apps/server/files/src/services/ffmpeg/services/ffmpeg.service.spec.ts',
  'apps/server/files/src/services/remotion/remotion-render-job.service.spec.ts',
  // keep: The ffmpeg invocation, temp-file cleanup and storage keys are the behaviour.
  'apps/server/files/src/services/thumbnails/video-thumbnail.service.spec.ts',
  'apps/server/files/src/services/video-merge/video-merge-job.service.spec.ts',
  'apps/server/files/src/services/youtube/youtube.service.spec.ts',
  'apps/server/mcp/src/services/tool-registry.alias.spec.ts',
  'apps/server/mcp/src/services/tool-registry.campaign.spec.ts',
  // keep: Security guard: which terminal sockets are rejected, accepted or sent events, by origin and token.
  'apps/server/notifications/src/services/terminal/terminal.gateway.spec.ts',
  'apps/server/slack/src/services/__tests__/slack-bot-manager.service.spec.ts',
  'apps/server/slack/src/services/__tests__/slack-bot-manager.workflows.spec.ts',
  // keep: Handler wiring: each command and action delegates to the workflow service with the right ids; there is no result to return.
  'apps/server/slack/src/services/slack-bot-handlers.spec.ts',
  'apps/server/telegram/src/services/__tests__/telegram-bot-handlers.spec.ts',
  'apps/server/telegram/src/services/__tests__/telegram-bot-manager.service.spec.ts',
  'apps/server/workers/src/crons/ingredients/cron.ingredients.service.spec.ts',
  'apps/server/workers/src/crons/tiktok/cron.tiktok-status.service.spec.ts',
  'apps/server/workers/src/monitoring/queue-health-monitor.service.spec.ts',
  'apps/server/workers/src/monitoring/queue-metrics.service.spec.ts',
  // keep: Which key polls the provider and how the generation is finalized, failed or retained (BYOK funding) is the behaviour.
  'apps/server/workers/src/processors/api/queues/replicate-poll/replicate-poll.processor.spec.ts',
  // keep: The sweep's effects (fail, silently cancel, leave alone, record the thread status) land on the queue and the execution store, not in a return value.
  'apps/server/workers/src/scheduling/pending-workflow-execution-reconcile.service.spec.ts',
  'apps/server/workers/src/scheduling/platform-schedule-registry.service.spec.ts',
  'apps/server/workers/src/scheduling/platform-workflow-schedules.service.spec.ts',
  'apps/server/workers/src/services/post-repeat-scheduler.service.spec.ts',
  'apps/server/workers/src/services/release-recurrence-materializer.service.spec.ts',
  'apps/server/workers/src/services/scheduled-post-workflow.service.spec.ts',
  'apps/server/workers/src/services/thread-comment-delivery.service.spec.ts',
  // keep: Initialization order is the behaviour: the SDK loads after idle and held errors are replayed to it.
  'apps/marketing/src/sentry/deferred-sentry.test.ts',
  'packages/agent/src/components/AgentFullPage.spec.tsx',
  'packages/agent/src/components/AgentWorkObjects.spec.tsx',
  'packages/agent/src/components/agent-cli-terminal.desktop-transport.spec.ts',
  'packages/agent/src/components/agent-cli-terminal.helpers.spec.ts',
  'packages/agent/src/hooks/agent-chat-container.ui-actions.spec.ts',
  // keep: Each stream event's contract is the store action and timer it triggers; the handlers return nothing.
  'packages/agent/src/hooks/agent-chat-stream.completion.spec.ts',
  // keep: Each stream event's contract is the store action and timer it triggers; the handlers return nothing.
  'packages/agent/src/hooks/agent-chat-stream.restore.spec.ts',
  // keep: Each stream event's contract is the store action and timer it triggers; the handlers return nothing.
  'packages/agent/src/hooks/agent-chat-stream.subscriptions.spec.ts',
  'packages/agent/src/hooks/use-agent-thread-status-push.spec.tsx',
  'packages/cli/tests/api/api-keys.test.ts',
  'packages/cli/tests/api/threads.test.ts',
  // keep: The CLI command's output is its calls: the API operation requested and what is printed.
  'packages/cli/tests/commands/keys.test.ts',
  'packages/cli/tests/commands/media-wait-recovery.test.ts',
  'packages/cli/tests/commands/performance.test.ts',
  'packages/cli/tests/commands/schedule.test.ts',
  'packages/cli/tests/commands/whoami.test.ts',
  'packages/cli/tests/commands/workflow.test.ts',
  // keep: Which of auth, update, cache refresh and navigation run at each completion boundary is the behaviour.
  'packages/contexts/onboarding/onboarding-context.test.tsx',
  // keep: The hand-off is the behaviour: the API call and the redirect URL carrying return_to and brand.
  'apps/web/src/hooks/agent/use-agent-oauth-connect/use-agent-oauth-connect.test.ts',
  // keep: The hand-off is the behaviour: the API call and the redirect URL carrying return_to and brand.
  'apps/web/src/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect.test.ts',
  // keep: Which ids are sent to the delete and retry APIs, and when the list refreshes, are the behaviour.
  'apps/web/src/hooks/data/ingredients/use-ingredients-list/use-failed-ingredient-recovery.test.ts',
  'apps/web/src/features/ingredients/hooks/use-ingredients-list/use-ingredients-actions.test.ts',
  'apps/web/src/features/posts/hooks/use-post-detail/use-post-detail-actions.test.ts',
  'apps/web/src/features/posts/hooks/use-post-detail/use-post-detail-media.test.ts',
  'apps/web/src/features/posts/hooks/use-post-detail/use-post-detail-thread.test.ts',
  'apps/web/src/hooks/prompt-bar/use-prompt-bar-sync/use-prompt-bar-sync.test.ts',
  'packages/hooks/ui/ingredient/use-enhance-upscale/use-enhance-upscale.test.ts',
  // keep: The hook returns no data; each action's contract is the service call it issues (patch status, upscale, clone, extend admission).
  'packages/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions.test.ts',
  'apps/web/src/features/ingredients/hooks/use-ingredient-metadata/use-ingredient-metadata.test.ts',
  // keep: The update is the PATCH it sends through executeWithLoading (url, payload, messages).
  'apps/web/src/features/ingredients/hooks/use-ingredient-sharing/use-ingredient-sharing.test.ts',
  'apps/web/src/hooks/ui/use-crud-modal/use-crud-modal.test.ts',
  'packages/hooks/ui/use-storyboard-entry/use-storyboard-entry.test.ts',
  // keep: The callback is the hook's output: when it runs is the whole behaviour.
  'packages/hooks/ui/use-visible-polling/use-visible-polling.test.ts',
  // keep: The callback is the hook's output: when it runs is the whole behaviour.
  'apps/web/src/hooks/utils/on-foreground/on-foreground.test.ts',
  // keep: The hook returns a subscribe function; its behaviour is the socket subscriptions it opens and the callbacks it runs.
  'apps/web/src/hooks/utils/use-generation-listener/use-generation-listener.test.ts',
  'packages/libs/bootstrap/env-loader.spec.ts',
  'packages/libs/bootstrap/graceful-drain.spec.ts',
  // keep: Bootstrap wiring: the shell boots, listens on the configured port and exits when startup fails.
  'packages/libs/bootstrap/run-service.spec.ts',
  'packages/libs/logger/logger.service.spec.ts',
  'packages/libs/redis/in-process-redis.service.spec.ts',
  'packages/libs/websockets/websockets.gateway.spec.ts',
  // keep: Wire contract: the room and event payload published for each status.
  'packages/libs/websockets/websockets.service.spec.ts',
  'packages/services/content/release-groups.service.test.ts',
  // keep: The logger's output is the behaviour: what reaches the console and Sentry, with which tags and fingerprint.
  'packages/services/core/logger.service.test.ts',
  'packages/storage/src/local-storage.provider.spec.ts',
  'apps/web/src/components/modals/content/post/PostDraftGenerator.test.tsx',
  // keep: Renders nothing; the behaviour is when it subscribes to live balance events and refreshes the balances.
  'apps/web/src/components/topbars/credits-bar/CreditsLiveSync.test.tsx',
  // keep: The helper's output channel is the injected stores and API client; it returns nothing.
  'packages/workflows/src/ui/stores/execution/helpers/pollPrediction.test.ts',
];
