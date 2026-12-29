import type {
  BotDocument,
  BotTarget,
} from '@api/collections/bots/schemas/bot.schema';
import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import { brandScope, scopedWhere } from '@api/index';
import { assertYoutubeMemberApproval } from '@api/publish-approvals/youtube-member-approval';
import { createYoutubeClient } from '@api/services/integrations/youtube/utils/youtube-client.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Platform } from '@genfeedai/contracts';
import { CredentialPlatform } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { Injectable } from '@nestjs/common';
import axios from 'axios';
import { OAuth2Client } from 'google-auth-library';

function requireString(
  value: string | null | undefined,
  field: string,
): string {
  if (!value) {
    throw new Error(`Livestream credential is missing ${field}`);
  }

  return value;
}

@Traced()
@Injectable()
export class BotsLivestreamDeliveryService {
  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async deliverMessage(
    bot: BotDocument,
    target: BotTarget,
    message: string,
  ): Promise<{ resolvedTargetId?: string }> {
    const credential = await this.resolveCredential(bot, target);

    if (target.platform === Platform.YOUTUBE) {
      assertYoutubeMemberApproval('chat');
      const liveChatId = await this.resolveYoutubeLiveChatId(
        target,
        credential,
      );
      await this.sendToYoutubeLiveChat(
        requireString(credential.accessToken, 'accessToken'),
        liveChatId,
        message,
      );
      return { resolvedTargetId: liveChatId };
    }

    const broadcasterId = target.channelId || credential.externalId;

    if (!broadcasterId) {
      throw new Error('Twitch target is missing broadcaster ID');
    }

    await this.sendToTwitchChat(
      requireString(credential.accessToken, 'accessToken'),
      broadcasterId,
      message,
      target.senderId || credential.externalId || undefined,
    );

    return { resolvedTargetId: broadcasterId };
  }

  private async resolveCredential(
    bot: BotDocument,
    target: BotTarget,
  ): Promise<CredentialDocument> {
    const credentialId = target.credentialId?.toString();

    if (!credentialId) {
      throw new Error(`No credential configured for ${target.platform} target`);
    }

    // Scalar FK: the legacy `organization` alias is undefined unless the query
    // populated the relation, so coercing it scoped this credential lookup to
    // the literal string "undefined" and every delivery failed to resolve.
    const organizationId = bot.organizationId;

    const credential = await this.prisma.credential.findFirst({
      // A brand's bot posts only from that brand's accounts, and each chat only
      // from an account of its own platform.
      where: scopedWhere(organizationId, {
        id: credentialId,
        isConnected: true,
        platform:
          target.platform === Platform.YOUTUBE
            ? CredentialPlatform.YOUTUBE
            : CredentialPlatform.TWITCH,
        ...brandScope(bot.brandId),
      }),
    });

    if (!credential) {
      throw new Error(
        `Credential ${credentialId} not found for livestream target`,
      );
    }

    // Secrets are encrypted at rest by CredentialsService; this path reads via
    // Prisma directly, so decrypt before the tokens reach the livestream APIs.
    return {
      ...credential,
      accessToken: credential.accessToken
        ? EncryptionUtil.decrypt(credential.accessToken)
        : credential.accessToken,
      refreshToken: credential.refreshToken
        ? EncryptionUtil.decrypt(credential.refreshToken)
        : credential.refreshToken,
    } as unknown as CredentialDocument;
  }

  private async resolveYoutubeLiveChatId(
    target: BotTarget,
    credential: CredentialDocument,
  ): Promise<string> {
    if (target.liveChatId) {
      return target.liveChatId;
    }

    const auth = new OAuth2Client(
      this.getConfigValue('GOOGLE_OAUTH_CLIENT_ID'),
      this.getConfigValue('GOOGLE_OAUTH_CLIENT_SECRET'),
      this.getConfigValue('YOUTUBE_REDIRECT_URI'),
    );
    auth.setCredentials({
      access_token: requireString(credential.accessToken, 'accessToken'),
      refresh_token: credential.refreshToken || undefined,
    });

    const youtube = await createYoutubeClient({
      auth,
      version: 'v3',
    });

    const broadcasts = await youtube.liveBroadcasts.list({
      broadcastStatus: 'active',
      mine: true,
      part: ['snippet', 'status'],
    });

    const activeBroadcast = broadcasts.data.items?.find(
      (broadcast) => broadcast.snippet?.liveChatId,
    );

    const liveChatId = activeBroadcast?.snippet?.liveChatId;

    if (!liveChatId) {
      throw new Error('No active YouTube live chat could be resolved');
    }

    return liveChatId;
  }

  private async sendToYoutubeLiveChat(
    token: string,
    liveChatId: string,
    message: string,
  ): Promise<void> {
    await axios.post(
      'https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet',
      {
        snippet: {
          liveChatId,
          textMessageDetails: {
            messageText: message,
          },
          type: 'textMessageEvent',
        },
      },
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
  }

  private async sendToTwitchChat(
    token: string,
    broadcasterId: string,
    message: string,
    senderId?: string,
  ): Promise<void> {
    const twitchClientId = this.getConfigValue('TWITCH_CLIENT_ID');

    if (!twitchClientId) {
      throw new Error('TWITCH_CLIENT_ID is not configured');
    }

    const params = new URLSearchParams({
      broadcaster_id: broadcasterId,
      sender_id: senderId || broadcasterId,
    });

    await axios.post(
      `https://api.twitch.tv/helix/chat/messages?${params.toString()}`,
      {
        message,
      },
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Client-Id': twitchClientId,
          'Content-Type': 'application/json',
        },
      },
    );
  }

  private getConfigValue(key: string): string | undefined {
    const value = (
      this.configService as ConfigService & {
        get: (configKey: string) => string | number | boolean | undefined;
      }
    ).get(key);

    return typeof value === 'string' ? value : undefined;
  }
}
