import { get, post } from './client';
import { flattenCollection, type JsonApiDocument } from './json-api';

export interface Post {
  id: string;
  title?: string;
  platform?: string;
  status?: string;
  publishedAt?: string;
  scheduledAt?: string;
  engagementRate?: number;
  createdAt: string;
}

export async function listPosts(params?: {
  executionState?: string;
  limit?: number;
  platform?: string;
}): Promise<Post[]> {
  const query = new URLSearchParams();
  if (params?.platform) query.set('platform', params.platform);
  if (params?.executionState) query.set('executionState', params.executionState);
  if (params?.limit) query.set('limit', String(params.limit));
  const qs = query.toString();
  const path = qs ? `/posts?${qs}` : '/posts';
  const response = await get<JsonApiDocument>(path);
  return flattenCollection<Post>(response);
}

export interface PostRemoval {
  /** True only when the provider confirmed the network copy is gone. */
  deletedOnPlatform: boolean;
  media: {
    deleted: string[];
    kept: { id: string; reason: 'not-editable' | 'used-by-another-post' }[];
  };
  /** The link to the draft the provider holds; never a public URL. */
  draftUrl: string | null;
  platform: string | null;
  platformDeletion: 'deleted' | 'not-published' | 'not-requested';
  postId: string;
  previousStatus: string;
  publishedUrl: string | null;
  verified: { mediaGone: boolean; postGone: boolean };
}

/**
 * Deletes a post, with `includeMedia` the Library media only it uses, and with
 * `deleteOnPlatform` the post on its social network first (X, Mastodon and
 * Facebook Pages).
 */
export async function deletePost(
  id: string,
  options: { deleteOnPlatform?: boolean; includeMedia?: boolean } = {}
): Promise<PostRemoval> {
  return await post<PostRemoval>(`/posts/${encodeURIComponent(id)}/deletions`, {
    deleteOnPlatform: options.deleteOnPlatform === true,
    includeMedia: options.includeMedia === true,
  });
}

export interface PostPlatformEdit {
  description: string;
  /** The link to the draft the provider holds; never a public URL. */
  draftUrl: string | null;
  /** True only when the social network confirmed the live edit. */
  editedOnPlatform: boolean;
  label: string | null;
  platform: string;
  postId: string;
  publishedUrl: string | null;
}

/**
 * Edits a published post on its social network and in Genfeed, or updates only
 * Genfeed's stored copy when `localOnly` is true.
 */
export async function editPost(
  id: string,
  options: {
    brandId?: string;
    description?: string;
    label?: string;
    localOnly?: boolean;
  }
): Promise<PostPlatformEdit> {
  return await post<PostPlatformEdit>(`/posts/${encodeURIComponent(id)}/platform-edits`, {
    ...(options.brandId ? { brandId: options.brandId } : {}),
    ...(options.description !== undefined ? { description: options.description } : {}),
    ...(options.label !== undefined ? { label: options.label } : {}),
    ...(options.localOnly === true ? { localOnly: true } : {}),
  });
}
