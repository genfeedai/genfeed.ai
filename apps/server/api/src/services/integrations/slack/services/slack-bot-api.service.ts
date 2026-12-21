import type { SlackResponse } from '@api/services/integrations/slack/services/slack-api.types';
import {
  SLACK_API_URL,
  SlackApiError,
  sendSlackRequest,
} from '@api/services/integrations/slack/services/slack-api.util';
import type {
  SlackAuthorizedUser,
  SlackChatMessage,
  SlackResponseUrlMessage,
} from '@api/services/integrations/slack/services/slack-bot-api.types';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

/** Slack sends a button's `response_url` on this host only. */
const RESPONSE_URL_HOST = 'hooks.slack.com';
const MAX_RETRY_WAIT_MS = 3000;
const USER_ID_CLAIM = 'https://slack.com/user_id';
const TEAM_ID_CLAIM = 'https://slack.com/team_id';

type OpenIdTokenResponse = SlackResponse & { access_token?: string };
type OpenIdUserResponse = SlackResponse & Record<string, unknown>;

/**
 * Talks to Slack as Genfeed's app for the chat with the Genfeed agent. Each
 * workspace has its own bot token, from the brand that installed the app.
 *
 * @see https://docs.slack.dev/reference/methods/chat.postMessage
 * @see https://docs.slack.dev/authentication/sign-in-with-slack
 */
@Traced()
@Injectable()
export class SlackBotApiService {
  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {}

  /** The id of the app's direct message with the person (`im:write`). */
  async openDirectMessage(botToken: string, userId: string): Promise<string> {
    const data = await this.call(botToken, 'conversations.open', {
      users: userId,
    });
    if (!isRecord(data.channel) || typeof data.channel.id !== 'string') {
      throw new SlackApiError(
        'Slack opened the direct message without naming it',
        'unavailable',
        200,
      );
    }
    return data.channel.id;
  }

  async postMessage(
    botToken: string,
    channel: string,
    message: SlackChatMessage,
  ): Promise<void> {
    await this.call(botToken, 'chat.postMessage', {
      ...message,
      channel,
      unfurl_links: false,
    });
  }

  /** A message only `user` sees, in a channel they are in. */
  async postEphemeral(
    botToken: string,
    channel: string,
    user: string,
    message: SlackChatMessage,
  ): Promise<void> {
    await this.call(botToken, 'chat.postEphemeral', {
      ...message,
      channel,
      user,
    });
  }

  /** Answers a button press, at most 5 times in 30 minutes. */
  async respond(
    responseUrl: string,
    message: SlackResponseUrlMessage,
  ): Promise<void> {
    if (new URL(responseUrl).host !== RESPONSE_URL_HOST) {
      throw new SlackApiError(
        'A Slack response URL must be on hooks.slack.com',
        'rejected',
        undefined,
      );
    }
    const response = await firstValueFrom(
      this.httpService.post<unknown>(responseUrl, message, {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        validateStatus: () => true,
      }),
    );
    if (response.status >= 300) {
      throw new SlackApiError(
        `Slack refused the button answer: HTTP ${response.status}`,
        response.status >= 500 ? 'unavailable' : 'rejected',
        response.status,
      );
    }
  }

  /**
   * The account that approved Genfeed, from the code Sign in with Slack sent
   * back (scopes `openid profile`).
   */
  async readAuthorizingUser(
    authorizationCode: string,
    redirectUri: string,
  ): Promise<SlackAuthorizedUser> {
    const clientId = this.configService.get('SLACK_CLIENT_ID');
    const clientSecret = this.configService.get('SLACK_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException('Slack is not set up');
    }
    const method = 'openid.connect.token';
    const grant = await sendSlackRequest<OpenIdTokenResponse>(method, () =>
      this.httpService.post<OpenIdTokenResponse>(
        `${SLACK_API_URL}/${method}`,
        new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code: authorizationCode,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        }).toString(),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          validateStatus: () => true,
        },
      ),
    );
    if (!grant.access_token) {
      throw new SlackApiError(
        'Slack approved Genfeed without an access token',
        'rejected',
        200,
      );
    }
    const user = await this.call<OpenIdUserResponse>(
      grant.access_token,
      'openid.connect.userInfo',
      {},
    );
    const userId = user[USER_ID_CLAIM];
    const teamId = user[TEAM_ID_CLAIM];
    if (typeof userId !== 'string' || typeof teamId !== 'string') {
      throw new SlackApiError(
        'Slack did not name the account that approved Genfeed',
        'rejected',
        200,
      );
    }
    return {
      ...(typeof user.name === 'string' && user.name
        ? { name: user.name }
        : {}),
      teamId,
      userId,
    };
  }

  /** Nothing sends a chat answer a second time, so a rate limit gets one wait. */
  private async call<T extends SlackResponse = SlackResponse>(
    token: string,
    method: string,
    params: Record<string, unknown>,
  ): Promise<T> {
    const send = () =>
      sendSlackRequest<T>(method, () =>
        this.httpService.post<T>(`${SLACK_API_URL}/${method}`, params, {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json; charset=utf-8',
          },
          validateStatus: () => true,
        }),
      );
    try {
      return await send();
    } catch (error: unknown) {
      if (!(error instanceof SlackApiError) || error.kind !== 'rate_limited') {
        throw error;
      }
      const waitMs = Math.min(error.retryAfterMs ?? 1000, MAX_RETRY_WAIT_MS);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return send();
    }
  }
}
