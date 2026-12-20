import type {
  IWhatsappMessageResponse,
  IWhatsappMessageStatusResponse,
  IWhatsappQuickReplyTemplateParams,
  IWhatsappSendMessageParams,
  IWhatsappSendTemplateParams,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

@Traced()
@Injectable()
export class WhatsappService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly httpService: HttpService,
  ) {}

  private getBaseUrl(): string {
    const accountSid = this.configService.get('WHATSAPP_TWILIO_ACCOUNT_SID');
    return `https://api.twilio.com/2010-04-01/Accounts/${accountSid}`;
  }

  private getAuthHeader(): string {
    const accountSid = this.configService.get('WHATSAPP_TWILIO_ACCOUNT_SID');
    const authToken = this.configService.get('WHATSAPP_TWILIO_AUTH_TOKEN');
    return `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
  }

  private getFromNumber(): string {
    const phoneNumber = this.configService.get('WHATSAPP_TWILIO_PHONE_NUMBER');
    return `whatsapp:${phoneNumber}`;
  }

  public async sendTextMessage(
    params: IWhatsappSendMessageParams,
  ): Promise<IWhatsappMessageResponse> {
    return await this.sendMessage(
      params.to,
      { Body: params.body },
      `${this.constructorName} ${CallerUtil.getCallerName()}`,
    );
  }

  public async sendMediaMessage(
    params: IWhatsappSendMessageParams,
  ): Promise<IWhatsappMessageResponse> {
    return await this.sendMessage(
      params.to,
      {
        Body: params.body,
        ...(params.mediaUrl ? { MediaUrl: params.mediaUrl } : {}),
      },
      `${this.constructorName} ${CallerUtil.getCallerName()}`,
      { hasMedia: !!params.mediaUrl },
    );
  }

  public async sendTemplateMessage(
    params: IWhatsappSendTemplateParams,
  ): Promise<IWhatsappMessageResponse> {
    return await this.sendMessage(
      params.to,
      {
        ContentSid: params.templateSid,
        ...(params.variables
          ? { ContentVariables: JSON.stringify(params.variables) }
          : {}),
      },
      `${this.constructorName} ${CallerUtil.getCallerName()}`,
      { templateSid: params.templateSid },
    );
  }

  /**
   * Store a message with reply buttons, which WhatsApp can only send from a
   * stored one. Variables `1` and `2` are the first button's title and id,
   * `3` and `4` the second's, and so on.
   */
  public async createQuickReplyTemplate(
    params: IWhatsappQuickReplyTemplateParams,
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const positions = Array.from({ length: params.buttonCount }, (_, i) => i);
    try {
      const response = await firstValueFrom(
        this.httpService.post<{ sid: string }>(
          'https://content.twilio.com/v1/Content',
          {
            friendly_name: params.name,
            language: 'en',
            types: {
              'twilio/quick-reply': {
                actions: positions.map((i) => ({
                  id: `{{${i * 2 + 2}}}`,
                  title: `{{${i * 2 + 1}}}`,
                })),
                body: params.body,
              },
            },
            variables: Object.fromEntries(
              positions.flatMap((i) => [
                [String(i * 2 + 1), `Option ${i + 1}`],
                [String(i * 2 + 2), `option-${i + 1}`],
              ]),
            ),
          },
          {
            headers: {
              Authorization: this.getAuthHeader(),
              'Content-Type': 'application/json',
            },
          },
        ),
      );
      this.loggerService.log(`${url} success`, {
        templateSid: response.data.sid,
      });
      return response.data.sid;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /** Show "typing" until the reply arrives, at most 25 seconds. */
  public async sendTyping(inboundMessageSid: string): Promise<void> {
    await firstValueFrom(
      this.httpService.post(
        'https://messaging.twilio.com/v3/Indicators/Typing.json',
        { channel: 'whatsapp', messageId: inboundMessageSid },
        {
          headers: {
            Authorization: this.getAuthHeader(),
            'Content-Type': 'application/json',
          },
        },
      ),
    );
  }

  private async sendMessage(
    to: string,
    content: Record<string, string>,
    caller: string,
    details: Record<string, unknown> = {},
  ): Promise<IWhatsappMessageResponse> {
    try {
      const response = await firstValueFrom(
        this.httpService.post<IWhatsappMessageResponse>(
          `${this.getBaseUrl()}/Messages.json`,
          new URLSearchParams({
            ...content,
            From: this.getFromNumber(),
            To: `whatsapp:${to}`,
          }).toString(),
          {
            headers: {
              Authorization: this.getAuthHeader(),
              'Content-Type': 'application/x-www-form-urlencoded',
            },
          },
        ),
      );
      this.loggerService.log(`${caller} success`, {
        ...details,
        messageSid: response.data.sid,
      });
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  public async getMessageStatus(
    messageSid: string,
  ): Promise<IWhatsappMessageStatusResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      const response = await firstValueFrom(
        this.httpService.get<IWhatsappMessageStatusResponse>(
          `${this.getBaseUrl()}/Messages/${messageSid}.json`,
          {
            headers: {
              Authorization: this.getAuthHeader(),
            },
          },
        ),
      );

      this.loggerService.log(`${url} success`, {
        messageSid,
        status: response.data.status,
      });
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
