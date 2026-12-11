import { S3Service } from '@files/services/s3/s3.service';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Post,
} from '@nestjs/common';

const MAX_URLS = 50;

/** Re-signs presigned URLs this bucket issued earlier. */
@Controller('files')
export class FilesPresignedRefreshController {
  constructor(private readonly s3Service: S3Service) {}

  /** Any value that is not one of our presigned URLs is returned as is. */
  @Post('presigned-download/refresh')
  async refreshPresignedDownloadUrls(
    @Body() body: { expiresInSeconds?: number; urls?: unknown },
  ) {
    const urls = Array.isArray(body.urls)
      ? body.urls.filter((url): url is string => typeof url === 'string')
      : [];
    if (urls.length === 0 || urls.length > MAX_URLS) {
      throw new HttpException(
        `urls must hold 1 to ${MAX_URLS} strings`,
        HttpStatus.BAD_REQUEST,
      );
    }
    // Five minutes unless the caller asks for longer, never more than an hour.
    const requested = Number(body.expiresInSeconds);
    const expiresIn = Number.isFinite(requested)
      ? Math.min(Math.max(Math.floor(requested), 60), 3600)
      : 300;
    return {
      expiresIn,
      urls: await Promise.all(
        urls.map((url) =>
          this.s3Service.refreshPresignedDownloadUrl(url, expiresIn),
        ),
      ),
    };
  }
}
