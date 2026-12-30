import { BetterAuthModule } from '@api/auth/better-auth/better-auth.module';
import { AuthBootstrapController } from '@api/auth/controllers/auth-bootstrap.controller';
import { AuthDesktopController } from '@api/auth/controllers/auth-desktop.controller';
import { AuthDevicesController } from '@api/auth/controllers/auth-devices.controller';
import { AuthPhoneController } from '@api/auth/controllers/auth-phone.controller';
import { AuthWhoamiController } from '@api/auth/controllers/auth-whoami.controller';
import { AuthBootstrapService } from '@api/auth/services/auth-bootstrap.service';
import { AuthDesktopService } from '@api/auth/services/auth-desktop.service';
import { AuthDevicesService } from '@api/auth/services/auth-devices.service';
import { AuthPhoneService } from '@api/auth/services/auth-phone.service';
import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { BrandsModule } from '@api/collections/brands/brands.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { MembersModule } from '@api/collections/members/members.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { OrganizationsModule } from '@api/collections/organizations/organizations.module';
import { PostsModule } from '@api/collections/posts/posts.module';
import { StreaksModule } from '@api/collections/streaks/streaks.module';
import { SubscriptionsModule } from '@api/collections/subscriptions/subscriptions.module';
import { UserSetupModule } from '@api/collections/users/user-setup.module';
import { UsersModule } from '@api/collections/users/users.module';
import { CommonModule } from '@api/common/common.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { LowCreditThresholdModule } from '@api/services/low-credit-threshold/low-credit-threshold.module';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { RouterModule } from '@api/services/router/router.module';
import { TurboRunModule } from '@api/services/turbo-run/turbo-run.module';
import { ConfigModule } from '@libs/config/config.module';
import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';

@Module({
  controllers: [
    AuthBootstrapController,
    AuthWhoamiController,
    AuthDesktopController,
    AuthDevicesController,
    AuthPhoneController,
  ],
  exports: [PassportModule],
  imports: [
    PassportModule,
    OrganizationModuleAccessModule,
    ApiKeysModule,
    TurboRunModule,
    BetterAuthModule,
    BrandsModule,
    CommonModule,
    ConfigModule,
    CredentialsCoreModule,
    CreditsModule,
    MembersModule,
    NotificationsModule,
    OrganizationsModule,
    OrganizationSettingsModule,
    LowCreditThresholdModule,
    PostsModule,
    RouterModule,
    StreaksModule,
    SubscriptionsModule,
    UserSetupModule,
    UsersModule,
  ],
  providers: [
    AuthBootstrapService,
    AuthDesktopService,
    AuthDevicesService,
    AuthPhoneService,
  ],
})
export class AuthModule {}
