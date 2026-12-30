import { CardPadding, formatPlatformLabel } from '@genfeedai/contracts';
import type { IPublicContentPreviewPost } from '@genfeedai/contracts/interfaces';
import type { InvitePostCardProps } from '@props/content/invite.props';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import CreatorNetworkStack from './CreatorNetworkStack';
import CreatorPostMedia from './CreatorPostMedia';

function PostBody({
  alt,
  id,
  post,
}: {
  alt: string;
  id: string;
  post: IPublicContentPreviewPost;
}): React.ReactElement {
  return (
    <>
      {post.text ? (
        <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
          {post.text}
        </p>
      ) : null}
      <CreatorPostMedia
        alt={alt}
        media={post.media.map((item, index) => ({
          height: item.height,
          id: `${id}-${index}`,
          kind: item.kind,
          url: item.url,
          width: item.width,
        }))}
      />
    </>
  );
}

/**
 * One prepared draft, in full, as a card of its network: the account picture
 * with the network's mark, every word, and the pictures or video. A thread
 * shows its replies under the first post.
 */
export default function InvitePostCard({
  avatarUrl,
  brandName,
  handle,
  item,
}: InvitePostCardProps): React.ReactElement {
  const network = formatPlatformLabel(item.platform) ?? 'Post';
  const alt = `${network} draft by ${brandName}`;

  return (
    <article aria-label={`${network} draft`}>
      <Card padding={CardPadding.MD}>
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            {item.platform ? (
              <CreatorNetworkStack
                avatarUrl={avatarUrl}
                handle={handle}
                networks={[{ platform: item.platform }]}
                surface="card"
              />
            ) : null}
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-foreground">
                {brandName}
              </span>
              <span className="block text-xs text-foreground/60">
                {network}
              </span>
            </span>
          </span>
          <Badge variant="secondary">Draft</Badge>
        </div>
        <PostBody alt={alt} id={item.id} post={item} />
        {item.replies.map((reply, index) => (
          <div
            className="flex flex-col gap-3 border-t border-border pt-3"
            // biome-ignore lint/suspicious/noArrayIndexKey: replies have no public id and never reorder.
            key={index}
          >
            <PostBody alt={alt} id={`${item.id}-${index}`} post={reply} />
          </div>
        ))}
      </Card>
    </article>
  );
}
