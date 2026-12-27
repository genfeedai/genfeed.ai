/**
 * Tags Module
 * Tagging system: create tags, manage tag categories, tag-based filtering,
and tag auto-suggestions.
 */
import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { MembersModule } from '@api/collections/members/members.module';
import { TagsController } from '@api/collections/tags/controllers/tags.controller';
import { TagsService } from '@api/collections/tags/services/tags.service';
import { Module } from '@nestjs/common';

@Module({
  controllers: [TagsController],
  exports: [TagsService],
  imports: [BrandAccessModule, MembersModule],
  providers: [TagsService],
})
export class TagsModule {}
