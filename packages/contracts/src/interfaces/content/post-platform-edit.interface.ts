/**
 * What the API reports after a published post was edited on its social
 * network. It is returned only once the provider confirmed the change, and
 * the same text is then stored in Genfeed.
 */
export interface PostPlatformEditResult {
  description: string;
  label: string | null;
  platform: string;
  postId: string;
  /** The public URL of the post on its network. */
  publishedUrl: string | null;
}
