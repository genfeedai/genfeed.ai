import type {
  MessengerApiErrorBody,
  MessengerButton,
} from '@api/services/integrations/facebook/services/messenger-bot-api.types';
import {
  META_GRAPH_API_VERSION,
  META_GRAPH_URL,
} from '@genfeedai/integrations';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';

const RETRY_WAIT_MS = 1000;
const RETRYABLE_STATUSES: ReadonlySet<number | undefined> = new Set([429, 503]);
/** Graph's code for "too many messages at the moment". */
const RATE_LIMIT_CODE = 613;
/** Meta downloads the file before it answers. */
const ATTACHMENT_TIMEOUT_MS = 60_000;

/**
 * Sends as Genfeed's own Facebook Page, from the settings. A brand's connected
 * Page goes through `FacebookInboxService` and its credential instead.
 *
 * @see https://developers.facebook.com/docs/messenger-platform/reference/send-api
 */
@Traced()
@Injectable()
export class MessengerBotApiService {
  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {}

  async sendText(recipientId: string, text: string): Promise<void> {
    await this.sendMessage(recipientId, { text });
  }

  /** A text with up to 3 buttons under it. */
  async sendButtons(
    recipientId: string,
    text: string,
    buttons: MessengerButton[],
  ): Promise<void> {
    await this.sendMessage(recipientId, {
      attachment: {
        payload: {
          buttons: buttons.map((button) => ({ ...button, type: 'postback' })),
          template_type: 'button',
          text,
        },
        type: 'template',
      },
    });
  }

  async sendAttachment(
    recipientId: string,
    type: 'image' | 'video',
    url: string,
  ): Promise<void> {
    await this.sendMessage(
      recipientId,
      { attachment: { payload: { url }, type } },
      ATTACHMENT_TIMEOUT_MS,
    );
  }

  async sendTyping(recipientId: string): Promise<void> {
    await this.post({
      recipient: { id: recipientId },
      sender_action: 'typing_on',
    });
  }

  /** Nothing sends a reply a second time, so a passing failure gets one retry. */
  private async sendMessage(
    recipientId: string,
    message: Record<string, unknown>,
    timeout?: number,
  ): Promise<void> {
    const body = {
      message,
      messaging_type: 'RESPONSE',
      recipient: { id: recipientId },
    };
    try {
      await this.post(body, timeout);
    } catch (error: unknown) {
      if (!this.isPassing(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
      await this.post(body, timeout);
    }
  }

  private isPassing(error: unknown): boolean {
    if (!isAxiosError<MessengerApiErrorBody>(error) || !error.response) {
      return false;
    }
    const { data, status } = error.response;
    return (
      RETRYABLE_STATUSES.has(status) ||
      data?.error?.code === RATE_LIMIT_CODE ||
      data?.error?.is_transient === true
    );
  }

  private async post(
    body: Record<string, unknown>,
    timeout?: number,
  ): Promise<void> {
    const pageId = this.configService.get('MESSENGER_PAGE_ID');
    const accessToken = this.configService.get('MESSENGER_PAGE_ACCESS_TOKEN');
    if (!pageId || !accessToken) {
      throw new ServiceUnavailableException('Messenger is not set up');
    }
    const version =
      this.configService.get('FACEBOOK_API_VERSION') || META_GRAPH_API_VERSION;
    await firstValueFrom(
      this.httpService.post(
        `${META_GRAPH_URL}/${version}/${pageId}/messages`,
        body,
        { params: { access_token: accessToken }, ...(timeout && { timeout }) },
      ),
    );
  }
}
