import { MembersModule } from '@api/collections/members/members.module';
import { ReadOnlyRoleGuard } from '@api/helpers/guards/read-only-role/read-only-role.guard';
import { Module } from '@nestjs/common';

@Module({
  exports: [ReadOnlyRoleGuard],
  imports: [MembersModule],
  providers: [ReadOnlyRoleGuard],
})
export class ReadOnlyRoleModule {}
