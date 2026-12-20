import {
  type FacebookWebhookResult,
  FacebookWebhookService,
} from '@api/collections/social-inbox/services/facebook-webhook.service';
import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { MessengerEventsService } from '@api/services/bot-gateway/services/messenger-events.service';
import { Public } from '@libs/decorators/public.decorator';
import {
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/**
 * Facebook Page webhook. Register in the Meta app dashboard (Webhooks, object
 * Page): callback `{API_ORIGIN}/v1/webhooks/facebook`, verify token =
 * INSTAGRAM_WEBHOOK_VERIFY_TOKEN, fields `feed`, `messages`,
 * `messaging_postbacks` and `messaging_referrals`. `main.ts` mounts
 * `express.raw` on this path so the signature is checked against the exact
 * bytes Meta signed.
 *
 * A connected brand's Page feeds that brand's inbox. Genfeed's own Page
 * (MESSENGER_PAGE_ID) is where people write to Genfeed itself.
 */
@ApiTags('Webhooks')
@AutoSwagger()
@Public()
@Controller('webhooks/facebook')
export class FacebookWebhookController {
  constructor(
    private readonly facebookWebhookService: FacebookWebhookService,
    private readonly messengerEvents: MessengerEventsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Facebook webhook subscription handshake' })
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('X-Content-Type-Options', 'nosniff')
  verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') verifyToken?: string,
    @Query('hub.challenge') challenge?: string,
  ): string {
    return this.facebookWebhookService.verifyChallenge(
      mode,
      verifyToken,
      challenge,
    );
  }

  @Post()
  @SkipRoles()
  @HttpCode(200)
  @ApiOperation({ summary: 'Facebook Page comment and Messenger event intake' })
  async receive(
    @Req() request: Request,
    @Headers('x-hub-signature-256') signature?: string,
  ): Promise<FacebookWebhookResult & { status: 'accepted' }> {
    const payload = this.facebookWebhookService.readPayload(
      request.body,
      signature,
    );
    const result = await this.facebookWebhookService.syncInboxes(payload);
    await this.messengerEvents.handle(payload);

    return { ...result, status: 'accepted' };
  }
}
