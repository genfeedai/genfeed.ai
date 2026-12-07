import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { updateLinkedInPostCommentary } from '@api/services/integrations/linkedin/services/linkedin-image-upload.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';

/**
 * Changes the text of a post already published on LinkedIn, with the account
 * it was published from. Throws when LinkedIn refuses, so a caller never
 * believes the network copy changed when it did not.
 */
@Traced()
@Injectable()
export class LinkedInPostEditService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly linkedInService: LinkedInService,
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
  ) {}

  async updatePostText(
    organizationId: string,
    brandId: string,
    postUrn: string,
    text: string,
    credentialId?: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      const credential = await this.linkedInService.refreshToken(
        organizationId,
        brandId,
        credentialId,
      );
      if (!credential?.accessToken) {
        throw new Error('LinkedIn credential not found or invalid');
      }
      await updateLinkedInPostCommentary(this.httpService, {
        accessToken: EncryptionUtil.decrypt(credential.accessToken),
        commentary: text,
        postUrn,
      });
      this.loggerService.log(`${url} success`, { postUrn });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
