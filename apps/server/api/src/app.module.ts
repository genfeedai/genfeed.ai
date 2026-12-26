/**
 * API process root. Feature modules are grouped by domain so this file
 * stays the composition root rather than a 200-import registry.
 */

import process from 'node:process';
import { AgentAuthModule } from '@api/agent-auth/agent-auth.module';
import { AppCollectionsModule } from '@api/app-collections.module';
import { AppIntegrationsModule } from '@api/app-integrations.module';
import { AppProductServicesModule } from '@api/app-product-services.module';
import { AuthModule } from '@api/auth/auth.module';
import { BetterAuthModule } from '@api/auth/better-auth/better-auth.module';
import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { OrganizationsCoreModule } from '@api/collections/organizations/organizations-core.module';
import { LocalIdentityInterceptor } from '@api/common/interceptors/local-identity.interceptor';
import { OrgPrefixMiddleware } from '@api/common/middleware/org-prefix.middleware';
import { OrganizationModuleGuard } from '@api/common/organization-modules/organization-module.guard';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { OrganizationModuleExecutionInterceptor } from '@api/common/organization-modules/organization-module-execution.interceptor';
import { RequestContextModule } from '@api/common/request-context.module';
import { DevModule } from '@api/endpoints/dev/dev.module';
import { DocsModule } from '@api/endpoints/docs/docs.module';
import { SystemModule } from '@api/endpoints/system/system.module';
import { FeatureFlagGuard } from '@api/feature-flag/feature-flag.guard';
import { FeatureFlagModule } from '@api/feature-flag/feature-flag.module';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { AssignedBrandsModule } from '@api/helpers/guards/assigned-brands/assigned-brands.module';
import { CombinedAuthGuard } from '@api/helpers/guards/combined-auth/combined-auth.guard';
import { ReadOnlyRoleGuard } from '@api/helpers/guards/read-only-role/read-only-role.guard';
import { ReadOnlyRoleModule } from '@api/helpers/guards/read-only-role/read-only-role.module';
import { ActionOriginInterceptor } from '@api/helpers/interceptors/action-origin/action-origin.interceptor';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { RequestPrincipalInterceptor } from '@api/helpers/interceptors/request-principal/request-principal.interceptor';
import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { VoiceSamplesInterceptor } from '@api/helpers/interceptors/voice-samples/voice-samples.interceptor';
import { OAuthModule } from '@api/oauth/oauth.module';
import { CacheModule } from '@api/services/cache/cache.module';
import { MediaDeliveryResponseInterceptor } from '@api/services/media-urls/media-delivery-response.interceptor';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { MicroservicesService } from '@api/services/microservices/microservices.service';
import { findSelfHostedConfigIssues } from '@api/services/selfhosted-readiness/selfhosted-config-issues.util';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { RateLimitModule } from '@api/shared/modules/rate-limit/rate-limit.module';
import { SharedModule } from '@api/shared/shared.module';
import { isBetterAuthEnabled } from '@genfeedai/auth-client/server';
import { isSelfHostedDeployment } from '@genfeedai/config';
import { ConfigModule } from '@libs/config/config.module';
import { ConfigService } from '@libs/config/config.service';
import { HealthController } from '@libs/health/health.controller';
import {
  HEALTH_CONTRIBUTOR,
  type HealthContributor,
} from '@libs/health/health-contributor.interface';
import { LoggerModule } from '@libs/logger/logger.module';
import { RedisModule } from '@libs/redis/redis.module';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { SentryModule } from '@sentry/nestjs/setup';

@Module({
  // HealthController is registered here rather than through the global
  // HealthModule so it can inject this app's HEALTH_CONTRIBUTOR, which
  // reports peer microservices the API currently cannot reach (#3565).
  controllers: [HealthController],
  imports: [
    ConfigModule,
    LoggerModule,
    CacheModule,
    RateLimitModule,
    RedisModule.forRoot({
      configModule: ConfigModule,
      configService: ConfigService,
    }),
    SharedModule,
    MediaUrlsModule,
    PrismaModule,
    OrganizationsCoreModule,
    ApiKeysModule,
    RequestContextModule,
    EventEmitterModule.forRoot({
      delimiter: '.',
      ignoreErrors: false,
      maxListeners: 20,
      verboseMemoryLeak: true,
      wildcard: true,
    }),
    SentryModule.forRoot(),
    FeatureFlagModule,
    OrganizationModuleAccessModule,
    ReadOnlyRoleModule,
    AssignedBrandsModule,
    SystemModule,
    DocsModule,
    AgentAuthModule,
    AuthModule,
    BetterAuthModule,
    OAuthModule,
    AppCollectionsModule,
    AppIntegrationsModule,
    AppProductServicesModule,
    // biome-ignore lint/style/noProcessEnv: static module metadata is evaluated at import time, before DI
    ...(process.env.NODE_ENV === 'development' ? [DevModule] : []),
  ],
  providers: [
    OrgPrefixMiddleware,
    ApiKeyAuthGuard,
    BetterAuthGuard,
    {
      provide: APP_GUARD,
      useClass: CombinedAuthGuard,
    },
    // After auth: an Admin module/feature flag that is off answers 404 (#5468).
    {
      provide: APP_GUARD,
      useExisting: FeatureFlagGuard,
    },
    { provide: APP_GUARD, useExisting: OrganizationModuleGuard },
    // Analytics and support members are read-only on write routes.
    { provide: APP_GUARD, useExisting: ReadOnlyRoleGuard },
    // Members publish and see analytics only for their assigned brands.
    { provide: APP_GUARD, useExisting: AssignedBrandsGuard },
    {
      provide: APP_INTERCEPTOR,
      useClass: LocalIdentityInterceptor,
    },
    // Before every interceptor that may cache or share a read.
    {
      provide: APP_INTERCEPTOR,
      useClass: BrandLimitInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ActionOriginInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestPrincipalInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useExisting: OrganizationModuleExecutionInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: TenantContextInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: VoiceSamplesInterceptor,
    },
    { provide: APP_INTERCEPTOR, useExisting: MediaDeliveryResponseInterceptor },
    {
      inject: [MicroservicesService, ConfigService, PrismaService],
      provide: HEALTH_CONTRIBUTOR,
      useFactory: (
        microservicesService: MicroservicesService,
        configService: ConfigService,
        prismaService: PrismaService,
      ): HealthContributor => {
        // A self-hosted install can serve traffic while sign-in or generation
        // cannot work (#7886). Cloud keeps its own provisioning, so only
        // self-hosted re-checks its configuration here.
        const getConfigurationIssues = () =>
          isSelfHostedDeployment()
            ? findSelfHostedConfigIssues({
                apiPublicUrl: configService.get('GENFEEDAI_API_PUBLIC_URL'),
                appPublicUrl: configService.get('GENFEEDAI_PUBLIC_URL'),
                authSecret: configService.get('BETTER_AUTH_SECRET'),
                authTrustedOrigins: configService.get(
                  'BETTER_AUTH_TRUSTED_ORIGINS',
                ),
                authUrl: configService.get('BETTER_AUTH_URL'),
                isAuthEnabled: isBetterAuthEnabled(),
                openRouterApiKey: configService.get('OPENROUTER_API_KEY'),
              })
            : [];

        return {
          checkDependencies: async () => {
            const [, isRedisHealthy] = await Promise.all([
              prismaService.$queryRaw`SELECT 1`,
              microservicesService.checkRedisHealth(),
            ]);
            return isRedisHealthy;
          },
          getHealthDetails: async () => ({
            ...(await microservicesService.getHealthDetails()),
            configurationIssues: getConfigurationIssues(),
          }),
          getReadiness: () => {
            const readiness = microservicesService.getReadiness();
            const configurationIssues = getConfigurationIssues();

            return configurationIssues.length === 0
              ? readiness
              : { ...readiness, configurationIssues, status: 'degraded' };
          },
        };
      },
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(OrgPrefixMiddleware).forRoutes('*path');
  }
}
