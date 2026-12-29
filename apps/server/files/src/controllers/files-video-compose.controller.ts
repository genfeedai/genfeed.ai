import {
  type LabelCompositeRequest,
  type OrbitBlockoutRequest,
  type SplitScreenRequest,
  type TextOverlayRequest,
  type TrimVideoRequest,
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

  @Post('processing/orbit-blockout')
  async orbitBlockout(@Body() body: OrbitBlockoutRequest) {
    return this.videoComposeService.orbitBlockout(body);
  }

  @Post('processing/text-overlay')
  async textOverlay(@Body() body: TextOverlayRequest) {
    return this.videoComposeService.textOverlay(body);
  }

  @Post('processing/trim')
  async trimVideo(@Body() body: TrimVideoRequest) {
    return this.videoComposeService.trimVideo(body);
  }
}
