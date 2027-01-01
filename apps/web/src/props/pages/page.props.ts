export interface BrandPlatformHomePageProps {
  params: Promise<{
    brandSlug: string;
    orgSlug: string;
    platform: string;
  }>;
}

/**
 * Generic detail page props with id parameter
 * Used for /posts/[id], /brands/[id], /templates/[id], etc.
 */
export interface DetailPageProps {
  params: Promise<{ id: string }>;
}

export interface ApprovalDetailPageProps {
  params: Promise<{ approvalId: string }>;
}

export interface StoryboardRunPageProps {
  params: Promise<{ runId: string }>;
}

/** A Turbo, Motion or Clipper project page. */
export interface StudioProjectPageProps {
  params: Promise<{ projectId: string }>;
}
