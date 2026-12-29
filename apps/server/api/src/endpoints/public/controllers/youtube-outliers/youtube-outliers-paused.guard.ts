import {
  IS_YOUTUBE_OUTLIERS_PAUSED,
  YOUTUBE_OUTLIERS_PAUSED_ERROR_CODE,
  YOUTUBE_OUTLIERS_PAUSED_MESSAGE,
} from '@genfeedai/contracts';
import {
  type CanActivate,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

/** Refuses the outlier finder while it is paused, before the body is read. */
@Injectable()
export class YoutubeOutliersPausedGuard implements CanActivate {
  canActivate(): boolean {
    if (!IS_YOUTUBE_OUTLIERS_PAUSED) return true;
    throw new ForbiddenException({
      code: YOUTUBE_OUTLIERS_PAUSED_ERROR_CODE,
      detail: YOUTUBE_OUTLIERS_PAUSED_MESSAGE,
      message: YOUTUBE_OUTLIERS_PAUSED_MESSAGE,
      title: 'This tool is paused',
    });
  }
}
