import { UPLOAD_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import type {
  DiscordAuthorizedUser,
  DiscordCommand,
  DiscordFile,
  DiscordMessage,
} from '@api/services/integrations/discord/services/discord-bot-api.types';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { AxiosRequestConfig } from 'axios';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';

const DISCORD_API_URL = 'https://discord.com/api/v10';
const RETRY_WAIT_MS = 1000;
const RETRYABLE_STATUSES: ReadonlySet<number | undefined> = new Set([429, 503]);

/**
 * Talks to Discord as Genfeed's own app, from the settings. A brand's own
 * Discord server goes through `DiscordService` and its credential instead.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding
 */
@Traced()
@Injectable()
export class DiscordBotApiService {
  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {}

  /** A message after the first answer to an interaction, for 15 minutes. */
  async sendFollowup(
    applicationId: string,
    interactionToken: string,
    message: DiscordMessage,
    file?: DiscordFile,
  ): Promise<void> {
    await this.send(
      'post',
      `/webhooks/${applicationId}/${interactionToken}`,
      message,
      file,
    );
  }

  /** Changes the message whose button was pressed. */
  async editOriginal(
    applicationId: string,
    interactionToken: string,
    message: DiscordMessage,
  ): Promise<void> {
    await this.send(
      'patch',
      `/webhooks/${applicationId}/${interactionToken}/messages/@original`,
      message,
    );
  }

  /** Writes to the person in their direct messages with the app. */
  async sendDirectMessage(
    userId: string,
    message: DiscordMessage,
    file?: DiscordFile,
  ): Promise<void> {
    const { data: channel } = await this.withRetry(() =>
      firstValueFrom(
        this.httpService.post<{ id: string }>(
          `${DISCORD_API_URL}/users/@me/channels`,
          { recipient_id: userId },
          this.asBot(),
        ),
      ),
    );
    await this.send(
      'post',
      `/channels/${channel.id}/messages`,
      message,
      file,
      this.asBot(),
    );
  }

  /** The account that approved Genfeed, from the code Discord sent back. */
  async readAuthorizingUser(
    authorizationCode: string,
    redirectUri: string,
  ): Promise<DiscordAuthorizedUser> {
    const clientId = this.configService.get('DISCORD_CLIENT_ID');
    const clientSecret = this.configService.get('DISCORD_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException('Discord is not set up');
    }
    const { data: grant } = await firstValueFrom(
      this.httpService.post<{ access_token: string }>(
        `${DISCORD_API_URL}/oauth2/token`,
        new URLSearchParams({
          code: authorizationCode,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        }).toString(),
        {
          auth: { password: clientSecret, username: clientId },
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        },
      ),
    );
    const { data: user } = await firstValueFrom(
      this.httpService.get<{
        global_name?: string | null;
        id: string;
        username: string;
      }>(`${DISCORD_API_URL}/users/@me`, {
        headers: { Authorization: `Bearer ${grant.access_token}` },
      }),
    );
    return {
      ...(user.global_name ? { globalName: user.global_name } : {}),
      id: user.id,
      username: user.username,
    };
  }

  async listCommands(): Promise<DiscordCommand[]> {
    const { data } = await firstValueFrom(
      this.httpService.get<DiscordCommand[]>(this.commandsUrl(), this.asBot()),
    );
    return data;
  }

  /** Creates the command, or replaces the one with the same name. */
  async saveCommand(command: DiscordCommand): Promise<void> {
    await firstValueFrom(
      this.httpService.post(this.commandsUrl(), command, this.asBot()),
    );
  }

  private commandsUrl(): string {
    const clientId = this.configService.get('DISCORD_CLIENT_ID');
    if (!clientId) {
      throw new ServiceUnavailableException('Discord is not set up');
    }
    return `${DISCORD_API_URL}/applications/${clientId}/commands`;
  }

  private asBot(): AxiosRequestConfig {
    const botToken = this.configService.get('DISCORD_BOT_TOKEN');
    if (!botToken) {
      throw new ServiceUnavailableException('Discord is not set up');
    }
    return { headers: { Authorization: `Bot ${botToken}` } };
  }

  /** A file goes in a multipart body, where the message refers to it by name. */
  private async send(
    method: 'patch' | 'post',
    path: string,
    message: DiscordMessage,
    file?: DiscordFile,
    config: AxiosRequestConfig = {},
  ): Promise<void> {
    const body = () => {
      if (!file) return message;
      const form = new FormData();
      form.append(
        'payload_json',
        JSON.stringify({
          ...message,
          attachments: [{ filename: file.name, id: 0 }],
        }),
      );
      form.append('files[0]', new Blob([new Uint8Array(file.data)]), file.name);
      return form;
    };
    const options = file
      ? { ...config, timeout: UPLOAD_HTTP_TIMEOUT_MS }
      : config;
    await this.withRetry(() =>
      firstValueFrom(
        this.httpService[method](`${DISCORD_API_URL}${path}`, body(), options),
      ),
    );
  }

  /** Nothing sends a reply a second time, so a passing failure gets one retry. */
  private async withRetry<T>(send: () => Promise<T>): Promise<T> {
    try {
      return await send();
    } catch (error: unknown) {
      if (
        !isAxiosError(error) ||
        !RETRYABLE_STATUSES.has(error.response?.status)
      ) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
      return send();
    }
  }
}
