import { BadRequestException } from '@nestjs/common';

/** No single model can make a clip as long as the request asks for. */
export class VideoLengthUnavailableException extends BadRequestException {
  constructor(
    readonly requestedSeconds: number,
    readonly longestSeconds: number,
  ) {
    super(
      `The longest single clip available is ${longestSeconds} seconds, and ${requestedSeconds} seconds were requested. Ask for ${longestSeconds} seconds or less, or make the video from several clips.`,
    );
  }
}
