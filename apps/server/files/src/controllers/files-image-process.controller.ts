import { ImageProcessService } from '@files/services/image-process/image-process.service';
import type { ImageProcessResponse } from '@genfeedai/contracts/api-types/contracts';
import { Body, Controller, Post } from '@nestjs/common';

/**
 * The one place images from users, downloads and providers are decoded for the
 * API. The service key guard covers it like every other files route.
 */
@Controller('files')
export class FilesImageProcessController {
  constructor(private readonly imageProcessService: ImageProcessService) {}

  @Post('images/process')
  async process(@Body() body: unknown): Promise<ImageProcessResponse> {
    return this.imageProcessService.process(
      this.imageProcessService.parse(body),
    );
  }
}
