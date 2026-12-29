import { AddEventLooksDto } from '@api/events/dto/add-event-looks.dto';
import { CreateEventCheckoutDto } from '@api/events/dto/create-event-checkout.dto';
import {
  FilmApprovalDto,
  FilmCheckoutDto,
  FilmPreviewDto,
  FilmRegenerationDto,
} from '@api/events/dto/event-film.dto';
import { ResendEventOrderDto } from '@api/events/dto/resend-event-order.dto';
import { UploadEventPhotoDto } from '@api/events/dto/upload-event-photo.dto';
import {
  EventCheckoutService,
  resolveEventConfig,
} from '@api/events/event-checkout.service';
import { EventClaimService } from '@api/events/event-claim.service';
import { EventFilmsService } from '@api/events/event-films.service';
import { checkoutMetaConsent } from '@api/events/event-meta-consent';
import { EventOrdersService } from '@api/events/event-orders.service';
import { EventTurnstileService } from '@api/events/event-turnstile.service';
import { EVENT_UPLOAD_MAX_BYTES } from '@api/events/event-upload-image.util';
import { EventUploadsService } from '@api/events/event-uploads.service';
import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { Public } from '@libs/decorators/public.decorator';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  Post,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { memoryStorage } from 'multer';

const PRIVATE_NO_STORE = 'private, no-store';

function purchaseConsent(request: Request) {
  return checkoutMetaConsent(
    request.cookies,
    request.ip ?? '',
    request.headers['user-agent'],
  );
}

/**
 * Public routes of the event pages (genfeed.ai/christmas): upload a photo,
 * pay once, open the photos on a private link. No account is involved; the
 * private token in the emailed link is the only credential.
 */
@AutoSwagger()
@Public()
@Controller('public/events')
export class PublicEventsController {
  constructor(
    private readonly films: EventFilmsService,
    private readonly uploads: EventUploadsService,
    private readonly checkout: EventCheckoutService,
    private readonly orders: EventOrdersService,
    private readonly claims: EventClaimService,
    private readonly turnstile: EventTurnstileService,
  ) {}

  @Post('films/preview')
  @SkipRoles()
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimit([
    { limit: 5, scope: 'ip', windowMs: 3600_000 },
    { limit: 300, scope: 'global', windowMs: 3600_000 },
  ])
  async filmPreview(@Body() dto: FilmPreviewDto, @Ip() ip: string) {
    await this.turnstile.assertHuman(dto.turnstileToken, ip);
    return this.films.preview(dto);
  }

  @Get('films/:token')
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @RateLimit({ limit: 120, scope: 'ip', windowMs: 600_000 })
  film(@Param('token') token: string, @Query('session_id') sessionId?: string) {
    return this.films.view(token, sessionId);
  }

  @Post('films/:token/checkout')
  @SkipRoles()
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimit({ limit: 15, scope: 'ip', windowMs: 600_000 })
  filmCheckout(
    @Param('token') token: string,
    @Body() dto: FilmCheckoutDto,
    @Req() request: Request,
  ) {
    return this.checkout.filmCheckout(
      token,
      dto,
      purchaseConsent(request),
      request.headers,
    );
  }

  @Post('films/:token/approve')
  @SkipRoles()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ limit: 10, scope: 'ip', windowMs: 600_000 })
  approve(@Param('token') token: string, @Body() dto: FilmApprovalDto) {
    return this.films.review(token, { lines: dto.lines });
  }

  @Post('films/:token/regenerate')
  @SkipRoles()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ limit: 10, scope: 'ip', windowMs: 600_000 })
  regenerateScene(
    @Param('token') token: string,
    @Body() dto: FilmRegenerationDto,
  ) {
    return this.films.review(token, { position: dto.position });
  }

  @Post('films/:token/unsubscribe')
  @SkipRoles()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit({ limit: 10, scope: 'ip', windowMs: 600_000 })
  unsubscribe(@Param('token') token: string) {
    return this.films.unsubscribe(token);
  }

  @Post('uploads')
  @SkipRoles()
  @HttpCode(HttpStatus.CREATED)
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimit([
    { limit: 10, scope: 'ip', windowMs: 10 * 60_000 },
    { limit: 600, scope: 'global', windowMs: 10 * 60_000 },
  ])
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: EVENT_UPLOAD_MAX_BYTES, files: 1 },
      storage: memoryStorage(),
    }),
  )
  async upload(
    @UploadedFile() photo: Express.Multer.File | undefined,
    @Body() body: UploadEventPhotoDto,
    @Ip() ip: string,
  ): Promise<{ uploadId: string }> {
    await this.turnstile.assertHuman(body.turnstileToken, ip);
    this.uploads.sweepStaleInBackground();
    return this.uploads.create(photo);
  }

  @Get('checkout-sessions/:sessionId')
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimit({ limit: 120, scope: 'ip', windowMs: 10 * 60_000 })
  checkoutSession(@Param('sessionId') sessionId: string) {
    return this.orders.checkoutSessionStatus(sessionId);
  }

  @Get('orders/:token')
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @RateLimit({ limit: 120, scope: 'ip', windowMs: 10 * 60_000 })
  order(@Param('token') token: string) {
    return this.orders.view(token);
  }

  /** A free retry of one photo that did not come out. */
  @Post('orders/:token/images/:imageId/regenerate')
  @SkipRoles()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimit({ limit: 20, scope: 'ip', windowMs: 10 * 60_000 })
  async regenerate(
    @Param('token') token: string,
    @Param('imageId') imageId: string,
  ): Promise<void> {
    await this.orders.regenerate(token, imageId);
  }

  @Post('orders/resend')
  @SkipRoles()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimit({ limit: 5, scope: 'ip', windowMs: 10 * 60_000 })
  async resend(
    @Body() dto: ResendEventOrderDto,
    @Ip() ip: string,
  ): Promise<void> {
    await this.turnstile.assertHuman(dto.turnstileToken, ip);
    await this.orders.resend(dto);
  }

  @Post('orders/:token/looks')
  @SkipRoles()
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimit({ limit: 20, scope: 'ip', windowMs: 10 * 60_000 })
  addLooks(
    @Param('token') token: string,
    @Body() dto: AddEventLooksDto,
    @Req() request: Request,
  ) {
    return this.checkout.addLooks(token, dto, request.headers);
  }

  /**
   * "Open in Genfeed": emails a sign-in link to the address the order was paid
   * with. Nothing in the answer can sign anyone in; the photos move into the
   * account's Library when the buyer follows the link.
   */
  @Post('orders/:token/claim')
  @SkipRoles()
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimit({ limit: 5, scope: 'ip', windowMs: 10 * 60_000 })
  claim(@Param('token') token: string) {
    return this.claims.requestClaim(token);
  }

  @Post(':slug/checkout')
  @SkipRoles()
  @Header('Cache-Control', PRIVATE_NO_STORE)
  @RateLimit([
    { limit: 10, scope: 'ip', windowMs: 10 * 60_000 },
    { limit: 300, scope: 'global', windowMs: 10 * 60_000 },
  ])
  createCheckout(
    @Param('slug') slug: string,
    @Body() dto: CreateEventCheckoutDto,
    @Req() request: Request,
  ) {
    return this.checkout.createCheckout(
      slug,
      dto,
      purchaseConsent(request),
      request.headers,
    );
  }

  /** The page's public config: looks, prices, link lifetime. No prompts or models. */
  @Get(':slug')
  @RateLimit({ limit: 120, scope: 'ip', windowMs: 60_000 })
  config(@Param('slug') slug: string) {
    const config = resolveEventConfig(slug);
    return {
      film: config.film,
      label: config.label,
      linkTtlDays: config.linkTtlDays,
      looks: config.looks,
      pricing: config.pricing,
      slug: config.slug,
    };
  }
}
