import { AgentMemoriesController } from '@api/collections/agent-memories/controllers/agent-memories.controller';
import { CreateAgentMemoryDto } from '@api/collections/agent-memories/dto/create-agent-memory.dto';
import { AgentThreadsController } from '@api/collections/agent-threads/controllers/agent-threads.controller';
import {
  BulkUpdateAgentThreadsDto,
  UpdateAgentThreadDto,
} from '@api/collections/agent-threads/dto/update-agent-thread.dto';
import { ApiKeysController } from '@api/collections/api-keys/controllers/api-keys.controller';
import { ValidateApiKeyDto } from '@api/collections/api-keys/dto/validate-api-key.dto';
import { ArticlesTransformationsController } from '@api/collections/articles/controllers/transformations/articles-transformations.controller';
import {
  GenerateArticleImageDto,
  GenerateArticleVideoDto,
} from '@api/collections/articles/dto/article-transformation-bodies.dto';
import { CreateCredentialVerifyDto } from '@api/collections/credentials/dto/create-credential.dto';
import { ImagesResizeController } from '@api/collections/images/controllers/transformations/images-resize.controller';
import { ResizeImageBodyDto } from '@api/collections/images/dto/resize-image-body.dto';
import { IngredientExportsController } from '@api/collections/ingredients/controllers/ingredient-exports.controller';
import { ExportIngredientDto } from '@api/collections/ingredients/dto/export-ingredient.dto';
import { OrganizationsSettingsController } from '@api/collections/organizations/controllers/organizations-settings.controller';
import {
  SaveByokProviderKeyDto,
  ValidateByokProviderKeyDto,
} from '@api/collections/organizations/dto/byok-provider-key.dto';
import { OutreachCampaignTargetsController } from '@api/collections/outreach-campaigns/controllers/outreach-campaign-targets.controller';
import {
  DiscoverCampaignTargetsDto,
  ParseCampaignTargetUrlDto,
} from '@api/collections/outreach-campaigns/dto/campaign-target-bodies.dto';
import { PersonasContentController } from '@api/collections/personas/controllers/personas-content.controller';
import {
  GeneratePersonaContentPlanDto,
  PublishPersonaContentDto,
} from '@api/collections/personas/dto/persona-content-bodies.dto';
import { ReplyBotConfigsController } from '@api/collections/reply-bot-configs/controllers/reply-bot-configs.controller';
import {
  TestReplyGenerationDto,
  TriggerReplyBotPollingDto,
} from '@api/collections/reply-bot-configs/dto/reply-bot-test-bodies.dto';
import { VideosEditsController } from '@api/collections/videos/controllers/transformations/edits/videos-edits.controller';
import { VideosResizeController } from '@api/collections/videos/controllers/transformations/resize/videos-resize.controller';
import { ResizeVideoBodyDto } from '@api/collections/videos/dto/resize-video-body.dto';
import { TextOverlayBodyDto } from '@api/collections/videos/dto/text-overlay-body.dto';
import { TrimVideoBodyDto } from '@api/collections/videos/dto/trim-video-body.dto';
import { BlueskyController } from '@api/services/integrations/bluesky/controllers/bluesky.controller';
import { FacebookController } from '@api/services/integrations/facebook/controllers/facebook.controller';
import { FanvueController } from '@api/services/integrations/fanvue/controllers/fanvue.controller';
import { GoogleAdsController } from '@api/services/integrations/google-ads/controllers/google-ads.controller';
import { GoogleBusinessController } from '@api/services/integrations/google-business/controllers/google-business.controller';
import { GoogleSearchConsoleController } from '@api/services/integrations/google-search-console/controllers/google-search-console.controller';
import { InstagramController } from '@api/services/integrations/instagram/controllers/instagram.controller';
import { LinkedInController } from '@api/services/integrations/linkedin/controllers/linkedin.controller';
import { MastodonController } from '@api/services/integrations/mastodon/controllers/mastodon.controller';
import { MediumController } from '@api/services/integrations/medium/controllers/medium.controller';
import { PinterestController } from '@api/services/integrations/pinterest/controllers/pinterest.controller';
import { RedditController } from '@api/services/integrations/reddit/controllers/reddit.controller';
import { ShopifyController } from '@api/services/integrations/shopify/controllers/shopify.controller';
import { SnapchatController } from '@api/services/integrations/snapchat/controllers/snapchat.controller';
import { ThreadsController } from '@api/services/integrations/threads/controllers/threads.controller';
import { TiktokController } from '@api/services/integrations/tiktok/controllers/tiktok.controller';
import { TwitterController } from '@api/services/integrations/twitter/controllers/twitter.controller';
import { WordpressController } from '@api/services/integrations/wordpress/controllers/wordpress.controller';
import { XAdsController } from '@api/services/integrations/x-ads/controllers/x-ads.controller';
import { YoutubeController } from '@api/services/integrations/youtube/controllers/youtube.controller';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { describe, expect, it } from 'vitest';

/**
 * A request body typed as an interface, an object literal or `Partial<Dto>` is
 * erased at runtime, so the global validation pipe sees `Object` and checks
 * nothing. Each handler below binds its body to a DTO class; the compiler
 * emits that class as the parameter's runtime type, which is what the pipe
 * reads. The DTOs' own rules are exercised in `request-body-dtos.spec.ts`.
 */
const BODY_BINDINGS: ReadonlyArray<
  [string, new (...args: never[]) => object, string, new () => object]
> = [
  [
    'AgentMemoriesController.create',
    AgentMemoriesController,
    'create',
    CreateAgentMemoryDto,
  ],
  [
    'AgentThreadsController.bulkUpdateThreads',
    AgentThreadsController,
    'bulkUpdateThreads',
    BulkUpdateAgentThreadsDto,
  ],
  [
    'AgentThreadsController.updateThread',
    AgentThreadsController,
    'updateThread',
    UpdateAgentThreadDto,
  ],
  [
    'ArticlesTransformationsController.generateImageFromArticle',
    ArticlesTransformationsController,
    'generateImageFromArticle',
    GenerateArticleImageDto,
  ],
  [
    'ArticlesTransformationsController.generateVideoFromArticle',
    ArticlesTransformationsController,
    'generateVideoFromArticle',
    GenerateArticleVideoDto,
  ],
  [
    'ImagesResizeController.resizeImage',
    ImagesResizeController,
    'resizeImage',
    ResizeImageBodyDto,
  ],
  [
    'IngredientExportsController.export',
    IngredientExportsController,
    'export',
    ExportIngredientDto,
  ],
  [
    'OrganizationsSettingsController.validateByokProviderKey',
    OrganizationsSettingsController,
    'validateByokProviderKey',
    ValidateByokProviderKeyDto,
  ],
  [
    'OrganizationsSettingsController.saveByokProviderKey',
    OrganizationsSettingsController,
    'saveByokProviderKey',
    SaveByokProviderKeyDto,
  ],
  [
    'OutreachCampaignTargetsController.discoverTargets',
    OutreachCampaignTargetsController,
    'discoverTargets',
    DiscoverCampaignTargetsDto,
  ],
  [
    'PersonasContentController.generateContentPlan',
    PersonasContentController,
    'generateContentPlan',
    GeneratePersonaContentPlanDto,
  ],
  [
    'PersonasContentController.publish',
    PersonasContentController,
    'publish',
    PublishPersonaContentDto,
  ],
  [
    'ReplyBotConfigsController.testReplyGeneration',
    ReplyBotConfigsController,
    'testReplyGeneration',
    TestReplyGenerationDto,
  ],
  [
    'ReplyBotConfigsController.triggerPolling',
    ReplyBotConfigsController,
    'triggerPolling',
    TriggerReplyBotPollingDto,
  ],
  [
    'VideosEditsController.trimVideo',
    VideosEditsController,
    'trimVideo',
    TrimVideoBodyDto,
  ],
  [
    'VideosEditsController.addTextOverlay',
    VideosEditsController,
    'addTextOverlay',
    TextOverlayBodyDto,
  ],
  [
    'VideosResizeController.resizeVideo',
    VideosResizeController,
    'resizeVideo',
    ResizeVideoBodyDto,
  ],
  [
    'BlueskyController.verify',
    BlueskyController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'FacebookController.verify',
    FacebookController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'FanvueController.verify',
    FanvueController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'GoogleAdsController.verify',
    GoogleAdsController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'GoogleBusinessController.verify',
    GoogleBusinessController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'GoogleSearchConsoleController.verify',
    GoogleSearchConsoleController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'InstagramController.verify',
    InstagramController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'LinkedInController.verify',
    LinkedInController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'MastodonController.verify',
    MastodonController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'MediumController.verify',
    MediumController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'PinterestController.verify',
    PinterestController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'RedditController.verify',
    RedditController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'ShopifyController.verify',
    ShopifyController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'SnapchatController.verify',
    SnapchatController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'ThreadsController.verify',
    ThreadsController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'TiktokController.verify',
    TiktokController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'TwitterController.verify',
    TwitterController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'WordpressController.verify',
    WordpressController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'XAdsController.verify',
    XAdsController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'YoutubeController.verify',
    YoutubeController,
    'verify',
    CreateCredentialVerifyDto,
  ],
  [
    'ApiKeysController.validate',
    ApiKeysController,
    'validate',
    ValidateApiKeyDto,
  ],
  [
    'OutreachCampaignTargetsController.parseUrlEndpoint',
    OutreachCampaignTargetsController,
    'parseUrlEndpoint',
    ParseCampaignTargetUrlDto,
  ],
];

function bodyParamIndexes(
  controller: new (...args: never[]) => object,
  method: string,
): number[] {
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, method) as
    | Record<string, { index: number }>
    | undefined;
  return Object.entries(args ?? {})
    .filter(([key]) => Number(key.split(':')[0]) === RouteParamtypes.BODY)
    .map(([, value]) => value.index);
}

describe('request bodies are bound to DTO classes', () => {
  it.each(BODY_BINDINGS)('%s', (_name, controller, method, dto) => {
    const [bodyIndex] = bodyParamIndexes(controller, method);
    expect(bodyIndex).toBeDefined();
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      controller.prototype,
      method,
    ) as unknown[];
    expect(paramTypes[bodyIndex]).toBe(dto);
  });
});
