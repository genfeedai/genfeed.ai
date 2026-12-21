import type { TokenRefreshService } from '@api/collections/credentials/utils/credential-token-refresh.util';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { FanvueService } from '@api/services/integrations/fanvue/services/fanvue.service';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import { GoogleBusinessService } from '@api/services/integrations/google-business/services/google-business.service';
import { GoogleSearchConsoleService } from '@api/services/integrations/google-search-console/services/google-search-console.service';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { PinterestService } from '@api/services/integrations/pinterest/services/pinterest.service';
import { RedditService } from '@api/services/integrations/reddit/services/reddit.service';
import { SnapchatService } from '@api/services/integrations/snapchat/services/snapchat.service';
import { ThreadsService } from '@api/services/integrations/threads/services/threads.service';
import { TiktokService } from '@api/services/integrations/tiktok/services/tiktok.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { Injectable } from '@nestjs/common';

/**
 * The platforms whose token can be refreshed, and the service that does it.
 * Manual refresh and the scheduled refresh both read this list.
 */
@Injectable()
export class CredentialRefresherRegistry {
  private readonly refreshers: ReadonlyMap<
    CredentialPlatform,
    TokenRefreshService
  >;

  constructor(
    facebook: FacebookService,
    fanvue: FanvueService,
    googleAds: GoogleAdsService,
    googleBusiness: GoogleBusinessService,
    googleSearchConsole: GoogleSearchConsoleService,
    instagram: InstagramService,
    linkedIn: LinkedInService,
    pinterest: PinterestService,
    reddit: RedditService,
    snapchat: SnapchatService,
    threads: ThreadsService,
    tiktok: TiktokService,
    twitter: TwitterService,
    youtube: YoutubeService,
  ) {
    this.refreshers = new Map<CredentialPlatform, TokenRefreshService>([
      [CredentialPlatform.FACEBOOK, facebook],
      [CredentialPlatform.FANVUE, fanvue],
      [CredentialPlatform.GOOGLE_ADS, googleAds],
      [CredentialPlatform.GOOGLE_BUSINESS, googleBusiness],
      [CredentialPlatform.GOOGLE_SEARCH_CONSOLE, googleSearchConsole],
      [CredentialPlatform.INSTAGRAM, instagram],
      [CredentialPlatform.LINKEDIN, linkedIn],
      [CredentialPlatform.PINTEREST, pinterest],
      [CredentialPlatform.REDDIT, reddit],
      [CredentialPlatform.SNAPCHAT, snapchat],
      [CredentialPlatform.THREADS, threads],
      [CredentialPlatform.TIKTOK, tiktok],
      [CredentialPlatform.TWITTER, twitter],
      [CredentialPlatform.YOUTUBE, youtube],
    ]);
  }

  get(platform: CredentialPlatform): TokenRefreshService | undefined {
    return this.refreshers.get(platform);
  }
}
