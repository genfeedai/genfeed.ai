import { PostFollowUpsController } from '@api/collections/post-follow-ups/controllers/post-follow-ups.controller';
import { PostFollowUpsService } from '@api/collections/post-follow-ups/services/post-follow-ups.service';
import { XQuoteEntitlementService } from '@api/collections/post-follow-ups/services/x-quote-entitlement.service';
import { Module } from '@nestjs/common';

@Module({
  controllers: [PostFollowUpsController],
  exports: [PostFollowUpsService, XQuoteEntitlementService],
  providers: [PostFollowUpsService, XQuoteEntitlementService],
})
export class PostFollowUpsModule {}
