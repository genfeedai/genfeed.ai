/**
 * The closed list of everything in the API that keeps a value beyond one call:
 * Redis reads, in-process maps, memoised fields and shared loads. A brand-limited
 * API key sees fewer rows than other callers (#9130), so each one has to say
 * why that difference cannot travel through it. A new one fails this spec until
 * somebody decides.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const SOURCE_ROOT = join(__dirname, '../..');

/** Built from rows a brand limit narrows: the file checks the limit itself. */
const GUARDED = [
  'auth/services/auth-bootstrap.service.ts',
  'cache/redis/redis-cache.interceptor.ts',
  'collections/agent-threads/services/agent-thread-audience.service.ts',
  'collections/contexts/services/knowledge-embedding-completion.service.ts',
  'collections/models/utils/unpriceable-model-ids.cache.ts',
  'collections/trends/services/modules/trend-cover.service.ts',
  'collections/trends/services/modules/trend-fetch.service.ts',
  'collections/trends/services/modules/trend-playback.service.ts',
  'collections/trends/services/modules/trend-source-preview.service.ts',
  'endpoints/admin/economics/provider-balances.service.ts',
  'services/agent-orchestrator/agent-chat-model-registry.service.ts',
  'services/cache/cache.service.ts',
  // Its signing cache is made by the guarded factory below.
  'services/media-urls/authorized-media-url.service.ts',
  'services/media-urls/media-signing-cache.util.ts',
  'services/router/model-outcome-feedback.service.ts',
  'services/router/router.service.ts',
  'shared/services/base/base.service.ts',
];

/**
 * Loads through `CacheService.getOrSet`, which skips the cache under a limit
 * unless the call names the brand the value belongs to, or says it holds none.
 */
const READ_THROUGH = [
  'collections/ingredients/services/ingredient-performance.service.ts',
  'collections/personas/services/character-image-inspection.service.ts',
  'collections/posts/services/post-draft-generation.service.ts',
  'services/agent-context-assembly/agent-context-assembly.service.ts',
  'services/brand-scraper/public-x-brand-source.service.ts',
  'services/pattern-matcher/pattern-matcher.service.ts',
  'services/router/prompt-fit.service.ts',
];

/** Keyed by organization and brand, and built for that brand alone. */
const BRAND_KEYED = [
  'collections/trends/services/modules/trend-brand-niche-video.service.ts',
  'services/instagram-inspiration/instagram-inspiration.service.ts',
];

/**
 * No database row a limit narrows: provider responses, platform-wide tables,
 * results named by their own content, and constants.
 */
const BRAND_NEUTRAL = [
  // Named by the organization and the audio itself: only who has it can ask.
  'services/speech-to-text/speech-to-text.service.ts',
  'collections/library-auto-sort/services/library-auto-sort.service.ts',
  'collections/news-radar/services/built-in-news-feeds.service.ts',
  'collections/news-radar/services/news-radar.service.ts',
  'collections/platform-settings/services/platform-settings.service.ts',
  'collections/tracked-links/services/link-card.service.ts',
  'collections/trends/services/modules/trend-source-items.service.ts',
  'collections/trends/services/modules/trend-video.service.ts',
  'collections/workflows/system-workflow-policy.util.ts',
  'collections/workflows/system-workflow-runner.service.ts',
  'collections/workflows/templates/workflow-templates.ts',
  'common/subscriptions/organization-paid-access.service.ts',
  'common/subscriptions/subscription-credit-grant.service.ts',
  'endpoints/ads-research/ads-discovery.service.ts',
  'endpoints/public/services/public-benchmark-arena.service.ts',
  'endpoints/system/releases.service.ts',
  'services/agent-threading/services/thread-context-compressor.service.ts',
  'services/brand-publish-policy/brand-policy-judge.service.ts',
  'services/email-media/email-media-url.service.ts',
  'services/integrations/apify/services/modules/apify-base.service.ts',
  'services/integrations/google-search-console/services/organic-search.service.ts',
  'services/integrations/instagram/services/instagram-authorized-signals.service.ts',
  'services/integrations/instagram/services/instagram-hashtag-search.service.ts',
  'services/integrations/linkedin/services/linkedin-authorized-signals.service.ts',
  'services/integrations/publishers/publisher-factory.service.ts',
  'services/integrations/tiktok/services/tiktok-authorized-signals.service.ts',
  'services/integrations/twitter/services/twitter-authorized-signals.service.ts',
  'services/integrations/youtube/services/youtube-authorized-signals.service.ts',
  'skills-pro/services/skill-registry.service.ts',
];

/** A token, marker, counter, claim or ordering chain: not a cached read. */
const STATE = [
  'collections/agent-threads/services/agent-local-turn-cards.service.ts',
  'collections/api-keys/services/api-keys.service.ts',
  'collections/posts/services/posts.service.ts',
  // Where a sync goes on in LinkedIn's list of one post: a number, never shown.
  'collections/social-inbox/services/social-inbox-ingestion.service.ts',
  'collections/tracked-links/services/tracked-links.service.ts',
  'collections/trainings/utils/training-create-claim.util.ts',
  'collections/trends/services/modules/trend-brand-read.service.ts',
  // What one run rendered, handed to its own delivery steps.
  'collections/workflows/services/trend-notification-workflow.service.ts',
  'collections/workflows/services/workflow-execution-progress.service.ts',
  'collections/workflows/services/workflow-node-graph-runner.service.ts',
  'collections/workflows/utils/trend-digest-sent-history.util.ts',
  // Sends still waiting for the Discord bot service to answer.
  'endpoints/admin/announcements/discord-announcement-sender.service.ts',
  'endpoints/webhooks/stripe/handlers/stripe-webhook-support.service.ts',
  'helpers/utils/idempotency/idempotency.util.ts',
  'queues/fake-bullmq-queue.ts',
  'services/agent-orchestrator/agent-stream-publisher.service.ts',
  'services/agent-orchestrator/agent-studio-handoff.service.ts',
  'services/agent-orchestrator/tools/agent-campaign-tool-handler.service.ts',
  'services/agent-orchestrator/tools/agent-tool-confirmation.service.ts',
  'services/agent-orchestrator/tools/agent-tool-pending-confirmation.util.ts',
  'services/agent-orchestrator/tools/agent-video-piece-gate.service.ts',
  'services/agent-reports/agent-report-delivery.service.ts',
  'services/agent-reports/agent-report-review.service.ts',
  'services/agent-threading/services/agent-execution-lane.service.ts',
  'services/bot-account-links/bot-account-links.service.ts',
  'services/bot-gateway/chat/bot-chat-buttons.service.ts',
  'services/bot-gateway/chat/discord-chat.transport.ts',
  'services/bot-gateway/chat/slack-chat.transport.ts',
  'services/bot-gateway/chat/whatsapp-chat.transport.ts',
  'services/bot-gateway/services/bot-callback-context.service.ts',
  'services/cache/cache-locks.ts',
  'services/cache/strategies/aggregation-cache.strategy.ts',
  'services/cache/strategies/brand-cache.strategy.ts',
  'services/cache/strategies/publication-cache.strategy.ts',
  'services/cache/strategies/user-cache.strategy.ts',
  'services/cache/strategies/video-cache.strategy.ts',
  'services/cache/strategies/vote-cache.strategy.ts',
  'services/harness/harness-review-feedback.service.ts',
  'services/integrations/crun/crun-preview-quote-lifecycle.ts',
  'services/integrations/google-business/services/google-business.service.ts',
  'services/integrations/stripe/services/managed-stripe-checkout.service.ts',
  'services/integrations/telegram/services/telegram-group-link.service.ts',
  'services/integrations/twitter/services/twitter-token-refresh.service.ts',
  'services/media-generation-receipts/media-generation-receipts.service.ts',
  'services/media-generation/media-generation.service.ts',
  'services/microservices/microservices.service.ts',
  'services/reply-bot/rate-limit.service.ts',
  'services/reply-bot/reply-post-watch.service.ts',
];

/** Lives inside one request, job or transaction. */
const PER_CALL = [
  'authorization/brand-access/workflow-actor.util.ts',
  'collections/content-learning/services/learning-dataset-graph.service.ts',
  'collections/content-learning/services/learning-dataset-publication-pins.ts',
  'collections/content-learning/services/learning-dependency.service.ts',
  'collections/content-learning/services/learning-publication-source.projection.ts',
  'collections/content-runs/services/storyboard-run-store.service.ts',
  'collections/images/services/image-generation-dispatch-claim.service.ts',
  'collections/images/services/image-generation-provider-dispatch.service.ts',
  'collections/personas/controllers/personas.controller.ts',
  'collections/videos/services/video-generation-submission-tracker.ts',
  'helpers/guards/roles/request-membership.util.ts',
  'helpers/guards/roles/roles.guard.ts',
  'services/media-urls/request-media-scope.ts',
];

/** Identity and membership, built before the request's limit is bound. */
const AUTHENTICATION = [
  'auth/better-auth/better-auth.service.ts',
  'collections/api-keys/utils/api-key-verify-cache.util.ts',
  'collections/credentials/services/credential-crypto.service.ts',
  'common/interceptors/local-identity.interceptor.ts',
  'common/middleware/request-context.middleware.ts',
  'common/services/membership-access-cache.service.ts',
  'common/services/redis-cache-snapshot.helper.ts',
  'helpers/guards/combined-auth/combined-auth.guard.ts',
  'oauth/services/enterprise-issuer-keys.service.ts',
  'oauth/services/oauth-client.service.ts',
  'services/integrations/bluesky/services/bluesky-oauth-key.service.ts',
  'services/typed-decisions/typed-decision-provider.resolver.ts',
];

/** Module tables with their entries written in the source. */
const CONSTANT_TABLES = [
  'collections/brands/utils/brand-kit-resolved-assets.util.ts',
  'collections/posts/services/post-account-fanout.service.ts',
  'collections/users/utils/signup-ip-location.util.ts',
  'collections/workflows/utils/workflow-platform-seed.util.ts',
  'events/event-look-generation.ts',
  'services/brand-render-evidence/brand-render-fonts.util.ts',
  'services/brand-scraper/brand-scraper-http.util.ts',
  'services/brand-validation/brand-replicate-vision.provider.ts',
  'services/byok/byok-provider-map.util.ts',
  'services/harness/harness.service.ts',
  'services/integrations/apify/utils/apify-actor-availability.util.ts',
  'services/prompt-enhancement/production-vocabulary.util.ts',
  'services/research-access/research-scan.context.ts',
  'services/router/routing-signals.service.ts',
];

const LISTS = [
  GUARDED,
  READ_THROUGH,
  BRAND_KEYED,
  BRAND_NEUTRAL,
  STATE,
  PER_CALL,
  AUTHENTICATION,
  CONSTANT_TABLES,
];

const SKIPPED_FILE =
  /(\.spec|\.test|fixture|\.testing|\.mock)|shared\/testing\//;
const CACHE_PROPERTY = /(\w+)\??:\s*(?:RedisCacheService|CacheService)\b/g;
const CACHE_METHODS =
  'get|set|getOrSet|getOrSetWithLock|mget|mset|setUnlessTagsInvalidated';
/** A class field or module constant holding a map that starts empty. */
const LONG_LIVED_MAP = [
  /^ {2}(?:(?:private|protected|public|readonly|static) )+\w+\??(?:\s*:[^=;(]+(?:\{[^}]*\}[^=;(]*)?)?\s*=\s*new (?:BrandGuarded|Weak)?Map\b(?![^;]*?\(\[)/m,
  /^(?:export )?const \w+(?::[^=\n]+)? = new (?:Weak)?Map\b(?![^;]*?\(\[)/m,
];
/** A field or factory that remembers a value or a load in flight. */
const MEMO = [
  /^ {2}(?:private|protected) (?:readonly )?\w*(?:[cC]ache[dD]?\w*|[pP]romise)\??\s*(?::[^=;]*(?:\| null|Promise<)[^=;]*)?=/m,
  /^ {2}private (?:cached\w*|\w+Promise|\w+Cache)\??:/m,
  /^export function create\w*Cache\b/m,
];

function keepsValues(source: string): boolean {
  const usesCache = [...source.matchAll(CACHE_PROPERTY)].some(([, name]) =>
    new RegExp(
      `\\b${name}\\??\\s*\\.\\s*(${CACHE_METHODS})\\s*(<[^()]*>)?\\(`,
    ).test(source),
  );
  return (
    usesCache ||
    /\.setex\(/.test(source) ||
    [...LONG_LIVED_MAP, ...MEMO].some((pattern) => pattern.test(source))
  );
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sourceFiles(path);
    }
    const name = relative(SOURCE_ROOT, path);
    return name.endsWith('.ts') && !SKIPPED_FILE.test(name) ? [name] : [];
  });
}

const read = (file: string) => readFileSync(join(SOURCE_ROOT, file), 'utf8');

describe('brand limit and kept values', () => {
  it('has a decision for every file that keeps a value', () => {
    const found = sourceFiles(SOURCE_ROOT)
      .filter((file) => keepsValues(read(file)))
      .sort();

    expect(found).toEqual(LISTS.flat().sort());
  });

  it.each(GUARDED)('%s checks the limit', (file) => {
    expect(read(file)).toMatch(
      /mayShareCache\(|BrandGuardedMap|allowedBrandIds|createTenantTtlCache/,
    );
  });

  it.each(READ_THROUGH)('%s says what its cached value holds', (file) => {
    expect(read(file)).toMatch(
      /isBrandNeutral: true|[{,]\s*brandId(: effectiveBrandId)?,\s*(ttl|tags)\b/,
    );
  });

  it('binds the limit before any other interceptor can share a read', () => {
    const module = read('app.module.ts');
    const bound = module.indexOf('useClass: BrandLimitInterceptor');

    expect(bound).toBeGreaterThan(-1);
    expect(bound).toBeLessThan(
      module.indexOf('useClass: ActionOriginInterceptor'),
    );
  });
});
