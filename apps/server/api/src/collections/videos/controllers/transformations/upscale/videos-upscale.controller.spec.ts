import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { VideosUpscaleController } from '@api/collections/videos/controllers/transformations/upscale/videos-upscale.controller';
import type { VideoEditDto } from '@api/collections/videos/dto/video-edit.dto';
import { VideoUpscaleService } from '@api/collections/videos/services/video-upscale.service';
import { CREDITS_KEY } from '@api/helpers/decorators/credits/credits.decorator';
import { ROLES_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { SingleOutputCreditsGuard } from '@api/helpers/guards/credits/single-output-credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ActivitySource } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
} from '@nestjs/common/constants';

vi.mock('@api/collections/videos/services/video-upscale.service', () => ({
  VideoUpscaleService: class {},
}));
vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeSingle: vi.fn((_request, _serializer, data) => ({ data })),
}));

const request = {} as RequestWithSelectedModel;
const user = { id: 'user_1', organizationId: 'org_1' } as unknown as User;
const videoId = testId('video');

describe('VideosUpscaleController', () => {
  const upscaled = { id: testId('ingredient'), type: 'video' };
  const videoUpscaleService = {
    upscaleVideo: vi.fn().mockResolvedValue(upscaled),
  };
  const controller = new VideosUpscaleController(
    videoUpscaleService as unknown as VideoUpscaleService,
  );

  it('upscales through the shared service and serializes the new video', async () => {
    const dto: VideoEditDto = { targetFps: 60, targetResolution: '4k' };

    const result = await controller.upscaleVideo(request, user, videoId, dto);

    expect(videoUpscaleService.upscaleVideo).toHaveBeenCalledWith(
      request,
      user,
      videoId,
      dto,
    );
    expect(result).toEqual({ data: upscaled });
  });

  it('declares upscale credit pricing for the interceptor', () => {
    expect(
      Reflect.getMetadata(
        CREDITS_KEY,
        VideosUpscaleController.prototype.upscaleVideo,
      ),
    ).toEqual({
      description: 'Video upscaling',
      settlement: 'completion',
      isBodyModelPriced: true,
      modelKey: MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
      source: ActivitySource.VIDEO_UPSCALE,
    });
  });

  it('pins one output before credit admission and validates the model', () => {
    expect(
      Reflect.getMetadata(
        GUARDS_METADATA,
        VideosUpscaleController.prototype.upscaleVideo,
      ),
    ).toEqual([SingleOutputCreditsGuard, CreditsGuard, ModelsGuard]);
    expect(
      Reflect.getMetadata(
        INTERCEPTORS_METADATA,
        VideosUpscaleController.prototype.upscaleVideo,
      ),
    ).toEqual([CreditsInterceptor]);
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        VideosUpscaleController.prototype.upscaleVideo,
      ),
    ).toBeUndefined();
  });
});
