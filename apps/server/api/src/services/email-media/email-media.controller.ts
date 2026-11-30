import { EmailMediaUrlService } from '@api/services/email-media/email-media-url.service';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { RateLimitGuard } from '@api/shared/guards/rate-limit/rate-limit.guard';
import { Public } from '@libs/decorators/public.decorator';
import { Controller, Get, Param, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';

/** The stable image link inside an email; see `EmailMediaUrlService`. */
@Public()
@Controller('email-media')
@UseGuards(RateLimitGuard)
export class EmailMediaController {
  constructor(private readonly media: EmailMediaUrlService) {}

  @Get(':token')
  @RateLimit({ limit: 300, scope: 'ip', windowMs: 60_000 })
  async preview(
    @Param('token') token: string,
    @Res() res: Response,
  ): Promise<void> {
    const { preview, sourceUrl } = await this.media.renderPreview(token);
    // A mail client loads this from another origin; the API default is same-origin only.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (preview) {
      // The bytes do not change for a claim, so the reader's own client may
      // keep them. Never `public`: a shared cache would go on serving an asset
      // the organization deleted until the entry expired.
      res
        .status(200)
        .setHeader('Cache-Control', 'private, max-age=86400')
        .setHeader('Content-Type', preview.contentType)
        .send(preview.body);
      return;
    }
    // The redirect target is signed for minutes; a cached redirect must not outlive it.
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.redirect(302, sourceUrl);
  }
}
