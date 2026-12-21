import {
  type LabelCompositeRequest,
  type SplitScreenRequest,
  type TextOverlayRequest,
  VideoComposeService,
} from '@files/services/video-compose/video-compose.service';
import { Body, Controller, Post } from '@nestjs/common';

@Controller('files')
export class FilesVideoComposeController {
  constructor(private readonly videoComposeService: VideoComposeService) {}

  @Post('processing/split-screen')
  async splitScreen(@Body() body: SplitScreenRequest) {
    return this.videoComposeService.splitScreen(body);
  }

  @Post('processing/label-composite')
  async labelComposite(@Body() body: LabelCompositeRequest) {
    return this.videoComposeService.labelComposite(body);
  }

  @Post('processing/text-overlay')
  async textOverlay(@Body() body: TextOverlayRequest) {
    return this.videoComposeService.textOverlay(body);
  }
}
