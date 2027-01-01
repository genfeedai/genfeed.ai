import type {
  VideoTileRequest,
  VideoTileResult,
} from '@files/services/video-tile/video-tile.interfaces';
import { VideoTileService } from '@files/services/video-tile/video-tile.service';
import { Body, Controller, Post } from '@nestjs/common';

@Controller('files')
export class FilesVideoTileController {
  constructor(private readonly videoTile: VideoTileService) {}

  @Post('processing/video-tile')
  async render(@Body() request: VideoTileRequest): Promise<VideoTileResult> {
    return this.videoTile.render(request);
  }
}
