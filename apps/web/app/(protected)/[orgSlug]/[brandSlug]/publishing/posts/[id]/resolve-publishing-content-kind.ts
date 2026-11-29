import type { ArtifactEditorType } from '@genfeedai/contracts/constants';
import { isServiceOperationError } from '@services/core/operation-error';
import type { ContentLookup } from '@/features/posts/props/publishing-content-editor-page.props';

export type { ContentLookup } from '@/features/posts/props/publishing-content-editor-page.props';

export type PublishingContentKind = ArtifactEditorType;

/**
 * Posts, articles, and newsletters are separate tables — there is no shared
 * `type` field on a unified content row. The Publishing desk hosts all three under
 * `/publishing/posts/:id`, so the editor is chosen by **which entity the id
 * actually belongs to**, not by a fragile `?kind=` query param.
 *
 * The desk reads the post first, through the same query the post editor uses,
 * so the overwhelming case (the route is `/publishing/posts/:id`) costs one
 * request. Only when no post owns the id does this look further: article, then
 * newsletter, stopping at the first hit. A collision across tables keeps
 * resolving to the earliest kind in that order.
 *
 * Only a 404 means "not this table". Any other failure (a 5xx, a dropped
 * connection, a 403) is thrown, so the desk reports a load error instead of
 * claiming that an id it could not check does not exist.
 */
export async function resolveNonPostContentKindFromId(
  contentId: string,
  services: {
    articles: ContentLookup;
    newsletters: ContentLookup;
  },
  signal?: AbortSignal,
): Promise<Exclude<PublishingContentKind, 'post'> | null> {
  const probes: Array<{
    kind: Exclude<PublishingContentKind, 'post'>;
    service: ContentLookup;
  }> = [
    { kind: 'article', service: services.articles },
    { kind: 'newsletter', service: services.newsletters },
  ];

  for (const { kind, service } of probes) {
    try {
      await service.findOne(contentId, {}, signal);
      return kind;
    } catch (error: unknown) {
      if (isServiceOperationError(error) && error.status === 404) {
        continue;
      }
      throw error;
    }
  }

  return null;
}
