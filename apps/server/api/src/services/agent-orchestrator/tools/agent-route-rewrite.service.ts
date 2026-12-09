import { resolveGenerationBrand } from '@api/collections/brands/utils/resolve-generation-brand.util';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
  createPublishingPostsFilterRoute,
  isBrandOnlyConnectorsHref,
  isPersonalSettingsPath,
  parseScopedAppPath,
} from '@genfeedai/contracts/constants';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable, Optional } from '@nestjs/common';

const CONTENT_DETAIL_PATH_PATTERN = /^\/content\/(?:posts|articles)\/(.+)$/;
const QUERY_OR_HASH_PATTERN = /[?#]/;

interface AgentBrandsServiceLike {
  findOne: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown> | null>;
}

interface AgentMembersServiceLike {
  findOne: (
    query: Record<string, unknown>,
  ) => Promise<{ currentBrandId?: unknown } | null>;
}

interface ToolRouteSlugs {
  brandSlug?: string;
  orgSlug: string;
}

const ROUTE_HREF_KEYS = new Set(['href', 'ctaHref', 'editorUrl']);
const ORG_LEVEL_ROUTE_PREFIXES = new Set([
  'agent',
  'chat',
  'overview',
  'settings',
]);
const UNSCOPED_ROUTE_PREFIXES = new Set([
  'admin',
  'login',
  'logout',
  'oauth',
  'onboarding',
  'playwright-ready',
  'request-access',
  'sign-up',
]);

/** Legacy unscoped paths that 404 after brand-scoping if left alone. */
const LEGACY_INTERNAL_PATH_REWRITES: Readonly<Record<string, string>> = {
  '/calendar': APP_ROUTES.PUBLISHING.CALENDAR,
  '/calendar/posts': APP_ROUTES.PUBLISHING.CALENDAR,
  '/drafts': createPublishingPostsFilterRoute({
    publicationState: 'not-posted',
  }),
  '/content/posts': APP_ROUTES.PUBLISHING.POSTS,
  '/content/articles': `${APP_ROUTES.PUBLISHING.POSTS}?platform=web`,
  '/overview': APP_ROUTES.WORKSPACE.OVERVIEW,
  '/review': APP_ROUTES.PUBLISHING.APPROVALS,
};

@Traced()
@Injectable()
export class AgentRouteRewriteService {
  constructor(
    private readonly loggerService: LoggerService,
    @Inject('AGENT_BRANDS_SERVICE')
    private readonly brandsService: AgentBrandsServiceLike,
    @Inject('AGENT_MEMBERS_SERVICE')
    private readonly membersService: AgentMembersServiceLike,
    @Optional()
    private readonly organizationsService?: OrganizationsService,
  ) {}

  async scopeToolResultHrefs(
    result: AgentToolResult,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.hasScopeableHref(result)) {
      return result;
    }

    const routeSlugs = await this.resolveToolRouteSlugs(ctx);
    if (!routeSlugs) {
      return result;
    }

    return this.scopeHrefFields(result, routeSlugs) as AgentToolResult;
  }

  private async resolveToolRouteSlugs(
    ctx: ToolExecutionContext,
  ): Promise<ToolRouteSlugs | null> {
    if (!this.organizationsService) {
      return null;
    }

    try {
      const organization = await this.organizationsService.findOne({
        id: ctx.organizationId,
      });
      const orgSlug = this.readRecordString(organization, 'slug');

      if (!orgSlug) {
        return null;
      }

      const brand = await this.resolveToolRouteBrand(ctx);
      const brandSlug = this.readRecordString(brand, 'slug');

      return {
        ...(brandSlug ? { brandSlug } : {}),
        orgSlug,
      };
    } catch (error: unknown) {
      this.loggerService.warn('Failed to resolve tool route slugs', {
        error: error instanceof Error ? error.message : String(error),
        organizationId: ctx.organizationId,
      });
      return null;
    }
  }

  private async resolveToolRouteBrand(
    ctx: ToolExecutionContext,
  ): Promise<Record<string, unknown> | null> {
    return resolveGenerationBrand({
      brandsService: this.brandsService,
      contextBrandId: ctx.brandId,
      membersService: this.membersService,
      organizationId: ctx.organizationId,
      userId: ctx.userId,
    });
  }

  private hasScopeableHref(value: unknown): boolean {
    if (Array.isArray(value)) {
      return value.some((item) => this.hasScopeableHref(item));
    }

    if (!this.isPlainRecord(value)) {
      return false;
    }

    return Object.entries(value).some(([key, nestedValue]) => {
      if (
        ROUTE_HREF_KEYS.has(key) &&
        typeof nestedValue === 'string' &&
        this.isScopeableInternalHref(nestedValue)
      ) {
        return true;
      }

      return this.hasScopeableHref(nestedValue);
    });
  }

  private scopeHrefFields(value: unknown, slugs: ToolRouteSlugs): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.scopeHrefFields(item, slugs));
    }

    if (!this.isPlainRecord(value)) {
      return value;
    }

    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => {
        if (ROUTE_HREF_KEYS.has(key) && typeof nestedValue === 'string') {
          return [key, this.scopeInternalHref(nestedValue, slugs)];
        }

        return [key, this.scopeHrefFields(nestedValue, slugs)];
      }),
    );
  }

  private scopeInternalHref(href: string, slugs: ToolRouteSlugs): string {
    if (!this.isScopeableInternalHref(href)) {
      return href;
    }

    const { path: rawPath, suffix: rawSuffix } = this.splitHrefSuffix(href);
    const isAlreadyScoped = rawPath.startsWith(`/${slugs.orgSlug}/`);
    const existingScope = parseScopedAppPath(rawPath);
    const appPath = isAlreadyScoped
      ? `/${rawPath.split('/').filter(Boolean).slice(2).join('/')}`
      : rawPath;
    const contentDetail = appPath.match(CONTENT_DETAIL_PATH_PATTERN);
    const rewrite =
      LEGACY_INTERNAL_PATH_REWRITES[appPath] ??
      (contentDetail
        ? `${APP_ROUTES.PUBLISHING.POSTS}/${contentDetail[1]}`
        : undefined);
    // Rewrites may carry their own query (`/drafts`, `/calendar`); merge the
    // caller's query into it instead of appending a second `?`.
    const { path, suffix } = rewrite
      ? this.splitHrefSuffix(
          rawSuffix.startsWith('?') && rewrite.includes('?')
            ? `${rewrite}&${rawSuffix.slice(1)}`
            : `${rewrite}${rawSuffix}`,
        )
      : { path: appPath, suffix: rawSuffix };
    const firstSegment = path.split('/').filter(Boolean)[0];

    if (!firstSegment || UNSCOPED_ROUTE_PREFIXES.has(firstSegment)) {
      return `${path}${suffix}`;
    }

    if (
      isPersonalSettingsPath(path) &&
      !(isAlreadyScoped && path === APP_ROUTES.SETTINGS.ROOT)
    ) {
      return `${path}${suffix}`;
    }
    if (isAlreadyScoped && path === APP_ROUTES.SETTINGS.ROOT) return href;
    if (firstSegment === 'settings') {
      const organizationRoute = createOrganizationAppRoute(slugs.orgSlug, path);
      const isBrandOnly = organizationRoute !== `/${slugs.orgSlug}/~${path}`;
      const brandSlug = isAlreadyScoped
        ? existingScope.brandSlug || slugs.brandSlug
        : slugs.brandSlug;
      return `${isBrandOnly && brandSlug ? createBrandAppRoute(slugs.orgSlug, brandSlug, path) : organizationRoute}${suffix}`;
    }
    if (isAlreadyScoped) {
      return `${existingScope.brandSlug ? createBrandAppRoute(slugs.orgSlug, existingScope.brandSlug, path) : createOrganizationAppRoute(slugs.orgSlug, path)}${suffix}`;
    }

    // Socials is one brand's accounts; the Connectors modal lists it only
    // under a brand, so its link carries the brand scope.
    if (isBrandOnlyConnectorsHref(`${path}${suffix}`) && slugs.brandSlug) {
      return `${createBrandAppRoute(slugs.orgSlug, slugs.brandSlug, path)}${suffix}`;
    }

    if (ORG_LEVEL_ROUTE_PREFIXES.has(firstSegment)) {
      return `${createOrganizationAppRoute(slugs.orgSlug, path)}${suffix}`;
    }

    if (slugs.brandSlug) {
      return `${createBrandAppRoute(slugs.orgSlug, slugs.brandSlug, path)}${suffix}`;
    }

    return `${createOrganizationAppRoute(slugs.orgSlug, path)}${suffix}`;
  }

  private isScopeableInternalHref(href: string): boolean {
    return href.startsWith('/') && !href.startsWith('//');
  }

  private splitHrefSuffix(href: string): { path: string; suffix: string } {
    const suffixStart = href.search(QUERY_OR_HASH_PATTERN);

    if (suffixStart === -1) {
      return { path: href, suffix: '' };
    }

    return {
      path: href.slice(0, suffixStart),
      suffix: href.slice(suffixStart),
    };
  }

  private isPlainRecord(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
    }

    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  private readRecordString(
    value: Record<string, unknown> | null | undefined,
    key: string,
  ): string | undefined {
    return value ? this.readOptionalString(value[key]) : undefined;
  }

  private readOptionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
      ? value.trim()
      : undefined;
  }
}
