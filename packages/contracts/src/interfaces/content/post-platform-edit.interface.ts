/**
 * What the API reports after a published post was edited. When `editedOnPlatform`
 * is true, the network confirmed the change first and Genfeed stored the same
 * text; when false (`localOnly: true`), only Genfeed's stored copy changed so
 * it matches a manual edit made on the network.
 */
export interface PostPlatformEditResult {
  description: string;
  /** The link to the draft the provider holds; never a public URL. */
  draftUrl: string | null;
  /** True only when the social network confirmed the live edit. */
  editedOnPlatform: boolean;
  label: string | null;
  platform: string;
  postId: string;
  /** The public URL of the post on its network; null for a provider draft. */
  publishedUrl: string | null;
}
