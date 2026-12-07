import { RedditService } from '@api/services/integrations/reddit/services/reddit.service';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const REDDIT_API_URL = 'https://oauth.reddit.com';

/**
 * Changes the body of a text post already published on Reddit, with the account
 * it was published from. Throws when Reddit refuses, so a caller never believes
 * the network copy changed when it did not.
 *
 * `/api/editusertext` needs the `edit` OAuth scope
 * (https://www.reddit.com/dev/api/#POST_api_editusertext). An account that
 * connected before Genfeed asked for it holds only `identity submit`, so Reddit
 * refuses its edit until the account reconnects.
 */
@Traced()
@Injectable()
export class RedditPostEditService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly redditService: RedditService,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
  ) {}

  /** @param postId - the submission id, with or without the `t3_` prefix. */
  async updateSelfText(
    organizationId: string,
    brandId: string,
    postId: string,
    text: string,
    credentialId?: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      const credential = await this.redditService.refreshToken(
        organizationId,
        brandId,
        credentialId,
      );
      if (!credential?.accessToken) {
        throw new Error('Reddit credential not found or invalid');
      }

      const params = new URLSearchParams();
      params.append('api_type', 'json');
      params.append(
        'thing_id',
        postId.startsWith('t3_') ? postId : `t3_${postId}`,
      );
      params.append('text', text);

      const response = await firstValueFrom(
        this.httpService.post(
          `${REDDIT_API_URL}/api/editusertext`,
          params.toString(),
          {
            headers: {
              Authorization: `Bearer ${EncryptionUtil.decrypt(credential.accessToken)}`,
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent':
                this.configService.get('REDDIT_USER_AGENT') || 'genfeed',
            },
          },
        ),
      );

      // With `api_type=json` Reddit answers a refusal with HTTP 200 and a
      // `json.errors` list of `[CODE, message, field]` rows.
      const json = isRecord(response.data) ? response.data.json : undefined;
      const errors =
        isRecord(json) && Array.isArray(json.errors) ? json.errors : [];
      if (errors.length > 0) {
        const first: unknown = errors[0];
        const code = Array.isArray(first) ? String(first[0]) : 'UNKNOWN';
        throw new Error(`Reddit rejected the edit: ${code}`);
      }
      this.loggerService.log(`${url} success`, { postId });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
