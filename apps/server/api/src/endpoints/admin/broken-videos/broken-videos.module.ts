import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { AdminBrokenVideosController } from '@api/endpoints/admin/broken-videos/broken-videos.controller';
import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { VideoRetentionModule } from '@api/services/video-retention/video-retention.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AdminBrokenVideosController],
  imports: [VideoRetentionModule],
  providers: [AdminAccessGuard, IpWhitelistGuard, SuperAdminGuard],
})
export class AdminBrokenVideosModule {}
