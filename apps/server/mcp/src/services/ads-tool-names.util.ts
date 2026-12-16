export const isMetaAdsTool = (name: string): boolean =>
  name.startsWith('get_meta_') || name.startsWith('compare_meta_');

export const isGoogleAdsTool = (name: string): boolean =>
  name.startsWith('get_google_ads_');

export const isTikTokAdsTool = (name: string): boolean =>
  name.startsWith('get_tiktok_');

/**
 * Platform-generic ads gateway (`/ads/:platform/*`) and public ads research
 * discovery/live-search tools (`/ads/research/{discover,search}`). The
 * `get_ads_` prefix is reserved for this executor (except agent-executor
 * tools like `get_ads_research` which classify first) — per-platform tools
 * use their own platform prefix (`get_meta_`, `get_google_ads_`, `get_tiktok_`).
 */
export const isAdsGatewayTool = (name: string): boolean =>
  name.startsWith('get_ads_') ||
  name.startsWith('update_ads_') ||
  name === 'create_ads_meta_draft';
