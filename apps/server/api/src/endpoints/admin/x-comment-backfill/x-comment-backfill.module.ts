import { SocialInboxModule } from '@api/collections/social-inbox/social-inbox.module';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { AdminXCommentBackfillController } from '@api/endpoints/admin/x-comment-backfill/x-comment-backfill.controller';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AdminXCommentBackfillController],
  imports: [SocialInboxModule],
  providers: [IpWhitelistGuard, SuperAdminGuard],
})
export class AdminXCommentBackfillModule {}
