/**
 * Ratchet baseline for check-cross-org-unsafe.ts (#2364).
 *
 * Every production `crossOrgUnsafe(` call site. Entries may ONLY be removed
 * or relocated with a reviewed reason — never added silently. The identifier
 * is the named CLOUD tenant-guard escape hatch; a boolean flag is forbidden.
 *
 * When this list is empty, the only legal production mention is the function
 * declaration itself.
 */

export type CrossOrgUnsafeBaselineEntry = {
  file: string;
  line: number;
};

export const CROSS_ORG_UNSAFE_BASELINE: readonly CrossOrgUnsafeBaselineEntry[] =
  [
    // #7552: superadmin all-organizations library listing; gated by the allOrganizations superadmin check in the controller.
    {
      file: 'apps/server/api/src/collections/ingredients/controllers/ingredients.controller.ts',
      line: 256,
    },
    // Superadmin failure resolution; the write itself is scoped to the execution row's own tenant.
    {
      file: 'apps/server/api/src/collections/workflow-executions/controllers/workflow-executions.controller.ts',
      line: 324,
    },
    // Platform-owned system workflow ids are read under the system principal.
    {
      file: 'apps/server/api/src/collections/workflow-executions/services/workflow-execution-query.util.ts',
      line: 62,
    },
    // Historical trend analysis intentionally reads only the shared global corpus; the Prisma where remains pinned to organizationId:null.
    {
      file: 'apps/server/api/src/collections/trends/services/modules/trend-analysis.service.ts',
      line: 112,
    },
    // #5217: billing account plan-limit counts run before the candidate
    // organization is linked (or, in linkOrganization, before the actor's
    // membership proof extends to it) — authorized by the actor's
    // BillingAccountMember role on the account, not by any organizationId.
    {
      file: 'apps/server/api/src/collections/billing-accounts/services/billing-accounts.service.ts',
      line: 502,
    },
    {
      file: 'apps/server/api/src/collections/billing-accounts/services/billing-accounts.service.ts',
      line: 913,
    },
    // #5511: admin-pinned Featured workflows are platform-curated and read by
    // every organization. The read is limited to the pinned ids, non-deleted
    // and non-system, and only a sanitized projection (display fields plus
    // the graph with source-org bindings blanked) leaves the service.
    {
      file: 'apps/server/api/src/collections/workflows/services/featured-workflows.service.ts',
      line: 171,
    },
    // #5763: the superadmin Generations ledger is a read-only cross-tenant view
    // of original/enhanced/compiled prompts plus result images and their cost.
    // It moved out of the ingredients controller into a superadmin-guarded
    // service; Library findAll, delete, and merge stay organization-scoped.
    {
      file: 'apps/server/api/src/collections/ingredients/services/admin-generation-reviews.service.ts',
      line: 35,
    },
    {
      file: 'apps/server/api/src/collections/ingredients/services/admin-generation-reviews.service.ts',
      line: 67,
    },
    // Superadmin prompt-only ledger: read-only list of prompts that have no
    // generation yet, behind the same superadmin guard as the Generations page.
    {
      file: 'apps/server/api/src/collections/prompts/services/admin-prompts.service.ts',
      line: 56,
    },
    // #5981: readPublicSources discovers only non-deleted ingredients that are
    // public (isPublic, scope PUBLIC, or on a visibility PUBLIC post) and keeps
    // only ids confirmed public; selected columns feed server-side grant
    // issuance only and are never returned over HTTP.
    {
      file: 'apps/server/api/src/services/media-urls/authorized-media-url.service.ts',
      line: 287,
    },
    // Platform-admin cross-organization media: the admin Library and Generations
    // list other tenants' assets, so preview grants for ids the organization
    // read did not resolve are issued after a platform-admin check in the
    // response interceptor. Only ids already present in the response are read,
    // and only a signed preview URL leaves the service.
    {
      file: 'apps/server/api/src/services/media-urls/authorized-media-url.service.ts',
      line: 882,
    },
    // Platform-admin batch refresh of those previews: the batch route verifies
    // the platform-admin role and reads only the ids the client already holds.
    {
      file: 'apps/server/api/src/collections/ingredients/controllers/ingredients.controller.ts',
      line: 365,
    },
    // Public brand pictures: the anonymous public profile (/u/<handle>) has no
    // organization to scope by. projectPublicBrandAssets reads only LOGO and
    // BANNER assets whose parent brand is non-deleted with scope PUBLIC, and
    // only the signed picture URL leaves the service (never the storage key).
    {
      file: 'apps/server/api/src/services/media-urls/authorized-media-url.service.ts',
      line: 499,
    },
    {
      file: 'apps/server/api/src/services/media-urls/authorized-media-url.service.ts',
      line: 526,
    },
    // Access discovery: findActiveForUserAccess lists the caller's own active
    // memberships by canonical users.id (userId in the where) to resolve which
    // organizations they belong to (org switcher, identity resolution,
    // onboarding). It never reads another user's rows. #5981 made handlers run
    // inside the tenant context, which turned this into a production 500.
    // #5502 moved this unchanged discovery call four lines for native-app imports.
    // The member role-authority helpers moved it again, unchanged.
    // Dropping the MemberDocument alias import moved it up one line, unchanged.
    {
      file: 'apps/server/api/src/collections/members/services/members.service.ts',
      line: 180,
    },
    // #6120: hidden system-workflow mirror upsert. System-principal rows are
    // platform-global and owned by the system principal, not the request
    // tenant.
    {
      file: 'apps/server/api/src/collections/workflows/system-workflow-mirror.util.ts',
      line: 35,
    },
    // #6120: assertHiddenSystemWorkflowParent reads the system-principal
    // parent workflow.
    {
      file: 'apps/server/api/src/collections/workflows/system-workflow-runner.service.ts',
      line: 915,
    },
    // #6120: one shared system-principal mirror lookup for normal and failure binding proofs; both callers retain exact principal/soft-delete fences.
    {
      file: 'apps/server/api/src/collections/visual-projects/services/visual-project-workflow.service.ts',
      line: 112,
    },
    // #6120: superadmin-only cross-organization workflow failure feed.
    {
      file: 'apps/server/api/src/collections/workflow-executions/controllers/workflow-executions.controller.ts',
      line: 234,
    },
    // #6120: marketplace lists public workflow templates published by every
    // organization.
    {
      file: 'apps/server/api/src/collections/workflows/controllers/workflow-marketplace.controller.ts',
      line: 176,
    },
    // #6120: runAsSuperAdmin, the single generic-CRUD seam where a verified
    // superadmin reads, edits or removes another organization's row or a
    // platform row (already permitted by
    // canUserReadEntity/canUserModifyEntity).
    {
      file: 'apps/server/api/src/shared/controllers/base-crud/base-crud-scope.util.ts',
      line: 34,
    },
    // Superadmin model detail and routing admin: every read and write targets
    // platform catalog rows (organizationId null) or the global provider
    // routing setting, so there is no tenant to scope to. The controller is
    // behind IpWhitelistGuard and SuperAdminGuard.
    {
      file: 'apps/server/api/src/collections/models/services/model-provider-offers.service.ts',
      line: 26,
    },
    {
      file: 'apps/server/api/src/collections/models/services/model-provider-offers.service.ts',
      line: 151,
    },
    {
      file: 'apps/server/api/src/collections/models/services/model-provider-offers.service.ts',
      line: 281,
    },
    // #6120: superadmin model lifecycle transition on the platform registry.
    // #6593: pricing projection extraction moves the existing three hatches;
    // authorization and cross-tenant behavior are unchanged. #12645 moves them
    // again (operator-override recording and schema inlining above them).
    {
      file: 'apps/server/api/src/collections/models/services/models.service.ts',
      line: 605,
    },
    // #6120: superadmin registry approve.
    {
      file: 'apps/server/api/src/collections/models/services/models.service.ts',
      line: 731,
    },
    // #6120: superadmin registry reject.
    {
      file: 'apps/server/api/src/collections/models/services/models.service.ts',
      line: 841,
    },
    // #6120: skill rows addressed by an already-authorized id or owner;
    // personal and system skills have no organization and grants cross
    // organizations.
    {
      file: 'apps/server/api/src/collections/skills/services/skill-authorized-row.ts',
      line: 11,
    },
    // #6120: platform-global trend refresh when no organization is named.
    {
      file: 'apps/server/api/src/collections/trends/services/modules/trend-analysis.service.ts',
      line: 65,
    },
    // #6120: platform admin trend corpus health.
    {
      file: 'apps/server/api/src/collections/trends/services/modules/trend-corpus-freshness.service.ts',
      line: 224,
    },
    // #6120: superadmin purge of synthetic trend rows.
    {
      file: 'apps/server/api/src/collections/trends/services/modules/trend-query.service.ts',
      line: 111,
    },
    // #6120: superadmin pricing report over the platform model registry.
    {
      file: 'apps/server/api/src/endpoints/admin/model-pricing/model-pricing.service.ts',
      line: 493,
    },
    // #6120: platform (organization-less) outbox and activity events.
    {
      file: 'apps/server/api/src/services/activity-recording/notification-outbox.writer.ts',
      line: 62,
    },
    // #6120: process-wide platform model registry cache; holds platform rows
    // only.
    {
      file: 'apps/server/api/src/services/agent-orchestrator/agent-chat-model-registry.service.ts',
      line: 190,
    },
    // #6120: global bearer-receipt lookup and claim of an organization-less
    // receipt.
    {
      file: 'apps/server/api/src/skills-pro/services/skill-download.service.ts',
      line: 383,
    },
    // #6120: superadmin platform billing-account migration; each write targets
    // that organization's own rows.
    {
      file: 'apps/server/api/src/collections/billing-accounts/services/billing-account-migration.service.ts',
      line: 28,
    },
    // #6120: detachOrganization sibling-organization lookup on the shared
    // billing account, after the OWNER proof.
    {
      file: 'apps/server/api/src/collections/billing-accounts/services/billing-accounts.service.ts',
      line: 759,
    },
    // #6120: superadmin may edit any live brand's handle.
    {
      file: 'apps/server/api/src/collections/brands/controllers/brand-access.helpers.ts',
      line: 97,
    },
    // #6120: brand relocation source lookup may live in another organization;
    // assertCanRelocate authorizes.
    {
      file: 'apps/server/api/src/collections/brands/controllers/brand-access.helpers.ts',
      line: 131,
    },
    // #7016: unchanged relocation preview, after extracting the async status controller; assertCanRelocate authorizes both tenants.
    {
      file: 'apps/server/api/src/collections/brands/controllers/brands.controller.ts',
      line: 313,
    },
    // #7016: unchanged superadmin brand list filtered across organizations; retained after extracting async status reads.
    {
      file: 'apps/server/api/src/collections/brands/controllers/brands.controller.ts',
      line: 391,
    },
    // #7016: unchanged relation hydration for already authorized brands, pinned to each row organization.
    {
      file: 'apps/server/api/src/collections/brands/controllers/brands.controller.ts',
      line: 417,
    },
    // #7016: relocation admission retains the original source-tenant receipt; discovery is bound to initiator/request id and assertCanRelocate authorizes both organizations before creation or response.
    {
      file: 'apps/server/api/src/collections/brands/services/brand-relocation-jobs.service.ts',
      line: 59,
    },
    // #7016: polling an initiator-owned immutable receipt spans its old source and destination; live elevated membership in both is required before returning its result.
    {
      file: 'apps/server/api/src/collections/brands/services/brand-relocation-jobs.service.ts',
      line: 150,
    },
    // #7016: internal platform recovery scans only processing receipt ids and redispatches durable commands; the worker reauthorizes each tenant pair before mutation.
    {
      file: 'apps/server/api/src/collections/brands/services/brand-relocation-jobs.service.ts',
      line: 192,
    },
    // #7016: worker execution replaces the old synchronous relocation boundary; the original accepted actor and live memberships authorize both tenants inside the serializable transaction.
    {
      file: 'apps/server/api/src/collections/brands/services/brand-relocation-jobs.service.ts',
      line: 226,
    },
    // #6120: brand slugs are globally unique across organizations, including
    // soft-deleted rows.
    {
      file: 'apps/server/api/src/collections/brands/services/brand-tenant-scope.util.ts',
      line: 17,
    },
    // #6120: superadmin content-learning account inventory and health.
    {
      file: 'apps/server/api/src/collections/content-learning/controllers/content-learning-admin.controller.ts',
      line: 86,
    },
    // #8168: superadmin prompt slot outcome report reads the organizations
    // named in the query, one organizationId-scoped query per organization.
    {
      file: 'apps/server/api/src/collections/content-learning/controllers/content-learning-admin.controller.ts',
      line: 132,
    },
    // #6120: platform emergency pause locates any organization's learning
    // account.
    {
      file: 'apps/server/api/src/collections/content-learning/services/learning-account.service.ts',
      line: 960,
    },
    // #6120: superadmin dataset assembly across consenting organizations, each
    // fenced by learningOrgFence.
    {
      file: 'apps/server/api/src/collections/content-learning/services/learning-dataset.service.ts',
      line: 230,
    },
    // #6120: invalidation walks cross-tenant derived learning lineage, fenced.
    {
      file: 'apps/server/api/src/collections/content-learning/services/learning-dependency.service.ts',
      line: 182,
    },
    // #6120: read-only pin lookups across contributing organizations.
    {
      file: 'apps/server/api/src/collections/content-learning/services/learning-dependency.service.ts',
      line: 757,
    },
    // #6120: the actor's own userId-scoped memberships in other organizations
    // (grantable organizations).
    {
      file: 'apps/server/api/src/collections/personas/services/persona-grants.service.ts',
      line: 64,
    },
    // #6120: brands of organizations the actor was just proven to administer.
    {
      file: 'apps/server/api/src/collections/personas/services/persona-grants.service.ts',
      line: 88,
    },
    // #6120: prior-paid check across the billing account's linked
    // organizations.
    {
      file: 'apps/server/api/src/collections/referrals/services/referrals.service.ts',
      line: 458,
    },
    // #6120: short codes are globally unique; public redirects resolve without
    // an organization.
    {
      file: 'apps/server/api/src/collections/tracked-links/services/tracked-links.service.ts',
      line: 151,
    },
    // #6120: superadmin platform-wide announcement history.
    {
      file: 'apps/server/api/src/endpoints/admin/announcements/announcements.service.ts',
      line: 166,
    },
    // #6120: runAsPlatformAdmin for the superadmin-guarded warm-up
    // provisioning in the target customer organization.
    {
      file: 'apps/server/api/src/endpoints/admin/warmup-accounts/warmup-accounts.controller.ts',
      line: 305,
    },
    // #6120: superadmin all-organizations analytics when no organization is
    // named.
    {
      file: 'apps/server/api/src/endpoints/analytics/analytics-tenant-scope.ts',
      line: 168,
    },
    // #6120: platform-wide email performance aggregate behind the superadmin
    // guards.
    {
      file: 'apps/server/api/src/services/email-performance/email-performance-report.service.ts',
      line: 35,
    },
    // #6120: superadmin activity list not pinned to the active organization.
    {
      file: 'apps/server/api/src/collections/activities/controllers/activities.controller.ts',
      line: 181,
    },
    // #6120: superadmin operates on a bot in any organization.
    {
      file: 'apps/server/api/src/collections/bots/controllers/bots.controller.ts',
      line: 302,
    },
    // #6120: superadmin list of another organization's credentials.
    {
      file: 'apps/server/api/src/collections/credentials/controllers/credentials.controller.ts',
      line: 153,
    },
    // #6120: superadmin-only GET credential by id across organizations.
    {
      file: 'apps/server/api/src/collections/credentials/controllers/credentials.controller.ts',
      line: 170,
    },
    // #6120: ledger idempotency keys are globally unique, so replay detection
    // is cross-organization.
    {
      file: 'apps/server/api/src/collections/credits/services/credits.utils.service.ts',
      line: 702,
    },
    // The free-trial expiry sweep discovers never-paid organizations past the
    // window across tenants; each one is then expired in its own
    // organization-scoped serializable transaction.
    {
      file: 'apps/server/api/src/collections/credits/services/free-trial.service.ts',
      line: 160,
    },
    // Email-verified grant: resolves the user's first owned organization; the entitlement is user-scoped, not tenant-scoped.
    {
      file: 'apps/server/api/src/collections/credits/listeners/email-verified-credits.listener.ts',
      line: 56,
    },
    // #6120: the signup welcome entitlement is user-scoped across the user's
    // owned organizations.
    {
      file: 'apps/server/api/src/collections/credits/services/onboarding-credit-grants.service.ts',
      line: 115,
    },
    // The free-trial entitlement is user-scoped across the user's owned
    // organizations, exactly like the signup gift above.
    {
      file: 'apps/server/api/src/collections/credits/services/onboarding-credit-grants.service.ts',
      line: 506,
    },
    // Free-credit abuse gate: the same mailbox, IP and grant velocity are
    // compared across all other users' organizations by design.
    {
      file: 'apps/server/api/src/collections/credits/services/signup-grant-eligibility.service.ts',
      line: 126,
    },
    // Free-credit abuse gate: first-session IP lookup for the signing-up user.
    {
      file: 'apps/server/api/src/collections/credits/services/signup-grant-eligibility.service.ts',
      line: 149,
    },
    // Free-credit abuse gate: counts recent free grants to other users on the
    // same IP across tenants.
    {
      file: 'apps/server/api/src/collections/credits/services/signup-grant-eligibility.service.ts',
      line: 168,
    },
    // #6120: superadmin reads another organization's blacklist entry.
    {
      file: 'apps/server/api/src/collections/elements/blacklists/controllers/blacklists.controller.ts',
      line: 147,
    },
    // #6120: superadmin edits another organization's blacklist entry.
    {
      file: 'apps/server/api/src/collections/elements/blacklists/controllers/blacklists.controller.ts',
      line: 170,
    },
    // #6120: superadmin names a foreign organization.
    {
      file: 'apps/server/api/src/collections/engagement-rules/controllers/engagement-rules.controller.ts',
      line: 141,
    },
    // #6120: superadmin reads any organization's folder.
    {
      file: 'apps/server/api/src/collections/folders/controllers/folders.controller.ts',
      line: 90,
    },
    // #6120: superadmin-only CRUD over platform (organization-less) font
    // families.
    {
      file: 'apps/server/api/src/collections/font-families/controllers/font-families.controller.ts',
      line: 82,
    },
    {
      file: 'apps/server/api/src/collections/font-families/controllers/font-families.controller.ts',
      line: 110,
    },
    {
      file: 'apps/server/api/src/collections/font-families/controllers/font-families.controller.ts',
      line: 125,
    },
    // #6120: superadmin may read any organization's article (findOne,
    // createPreviewLink).
    {
      file: 'apps/server/api/src/collections/articles/controllers/articles.controller.ts',
      line: 223,
    },
    // #6120: published public article slugs are unique across all
    // organizations.
    {
      file: 'apps/server/api/src/collections/articles/utils/article-slug.util.ts',
      line: 58,
    },
    // #6120: a granted persona avatar lives in the owning organization; used
    // only when grantedAvatarOwners.has(id).
    {
      file: 'apps/server/api/src/collections/images/services/image-generation-admission.service.ts',
      line: 137,
    },
    // #6120: superadmin-only routes read every organization's subscriptions
    // and wallets.
    {
      file: 'apps/server/api/src/collections/subscriptions/controllers/subscriptions.controller.ts',
      line: 312,
    },
    // #6120: a granted reference lives in the owning organization; used only
    // when grantedOwners.has(id).
    {
      file: 'apps/server/api/src/helpers/utils/reference/reference.util.ts',
      line: 139,
    },
    // #6120: platform maintenance sweep that expires stale recommendations
    // across every organization; each write is scoped to the row's own
    // organization.
    {
      file: 'apps/server/api/src/collections/ad-optimization-recommendations/services/ad-optimization-recommendations.service.ts',
      line: 152,
    },
  ];
